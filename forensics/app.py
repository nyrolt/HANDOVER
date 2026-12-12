"""
Deep File Metadata & Forensics Inspector — Backend (FastAPI) v8
Fixes & Upgrades over v7:
  1. DOCX Screenshot OCR & Content Conflict Engine (scans word/media/* for AWS Account IDs & visible user names)
  2. Document-level page-break deduplication (collapses br[page] in para N + lastRenderedPageBreak in para N+1, fixing Page 2->3 drift)
  3. Instance-level overlap deduplication (prevents 3-image stacks from double-counting the same patch as 'flagged 2x')
  4. Full-size inline multi-screenshot detection inside a single template textbox (catches 2 full screenshots packed into 1 output box)
  5. Ultra-wide cropped header/name strip detector (aspect ratio >= 6:1 alongside normal screenshots, excluding Page 1 header)
  6. Per-image Embedded Media Forensics card (dimensions, aspect ratio, hashes, PNG/EXIF tags, OCR summary)
  7. Clean Windows Uvicorn shutdown (no reloader CancelledError spam)

Install:
    pip install fastapi uvicorn python-multipart pypdf pillow pymupdf rapidocr-onnxruntime
Run:
    python app.py
Then open http://127.0.0.1:8000
"""

import asyncio
import hashlib
import importlib.util
import io
import math
import mimetypes
import hmac
import os
import re
import struct
import threading
import xml.etree.ElementTree as ET
import zipfile
import zlib
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

try:
    from fastapi import FastAPI, File, Header, HTTPException, UploadFile
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import FileResponse, JSONResponse

    HAS_FASTAPI = True
except ImportError:
    HAS_FASTAPI = False

try:
    from pypdf import PdfReader

    HAS_PYPDF = True
except ImportError:
    HAS_PYPDF = False

try:
    from PIL import ExifTags, Image

    HAS_PILLOW = True
except ImportError:
    HAS_PILLOW = False

try:
    import pymupdf as fitz  # PyMuPDF (modern import avoids fitz FutureWarning)

    HAS_PYMUPDF = True
except ImportError:
    try:
        import fitz  # type: ignore[no-redef]

        HAS_PYMUPDF = True
    except ImportError:
        HAS_PYMUPDF = False

OCR_BACKEND = None
_RAPID_OCR = None
_RAPID_OCR_INIT_FAILED = False
_RAPID_OCR_LOCK = threading.Lock()

if importlib.util.find_spec("rapidocr_onnxruntime") is not None:
    OCR_BACKEND = "rapidocr-onnxruntime"
elif importlib.util.find_spec("pytesseract") is not None:
    OCR_BACKEND = "pytesseract"


def _get_rapid_ocr():
    """Lazily initializes RapidOCR on first OCR invocation to keep startup and non-OCR scans fast."""
    global _RAPID_OCR, _RAPID_OCR_INIT_FAILED
    if _RAPID_OCR is not None or _RAPID_OCR_INIT_FAILED:
        return _RAPID_OCR
    with _RAPID_OCR_LOCK:
        if _RAPID_OCR is not None or _RAPID_OCR_INIT_FAILED:
            return _RAPID_OCR
        try:
            from rapidocr_onnxruntime import RapidOCR

            _RAPID_OCR = RapidOCR()
        except Exception:
            _RAPID_OCR_INIT_FAILED = True
            _RAPID_OCR = None
    return _RAPID_OCR

BASE_DIR = Path(__file__).resolve().parent
INDEX_HTML = BASE_DIR / "index.html"
EMU_PER_INCH = 914400.0


def _hydrate_env_from_root_dotenv() -> None:
    env_file = BASE_DIR.parent / ".env"
    if not env_file.exists():
        return
    try:
        for line in env_file.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            k, v = stripped.split("=", 1)
            key = k.strip()
            val = v.strip().strip("'").strip('"')
            if key and key not in os.environ:
                os.environ[key] = val
    except Exception:
        pass


_hydrate_env_from_root_dotenv()


def _safe_xml_fromstring(raw_xml: str) -> ET.Element:
    if "<!ENTITY" in raw_xml.upper() or "<!DOCTYPE" in raw_xml.upper():
        raise ET.ParseError("Blocked XML DTD/ENTITY declaration")
    return ET.fromstring(raw_xml)

def _load_allowed_scan_origins() -> List[str]:
    env_file = BASE_DIR.parent / ".env"
    env_vars: Dict[str, str] = {}
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            k, v = stripped.split("=", 1)
            env_vars[k.strip()] = v.strip().strip('"').strip("'")

    raw = (
        os.environ.get("ALLOWED_ORIGINS")
        or env_vars.get("ALLOWED_ORIGINS")
        or os.environ.get("VITE_APP_URL")
        or env_vars.get("VITE_APP_URL")
        or ""
    )
    origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip() and o.strip() != "*"]
    scan_self_origins = ["http://127.0.0.1:8000", "http://localhost:8000"]
    defaults = ["http://localhost:5173"]
    combined = (origins or defaults) + scan_self_origins
    return list(dict.fromkeys(combined))


def _is_production() -> bool:
    env_val = (
        os.environ.get("TEACHER_SCAN_ENV")
        or os.environ.get("NODE_ENV")
        or os.environ.get("ENV")
        or ""
    ).strip().lower()
    return env_val == "production"


if HAS_FASTAPI:
    _docs_enabled = (not _is_production()) or (
        os.environ.get("ENABLE_FORENSICS_DOCS", "").strip().lower() == "true"
    )
    app = FastAPI(
        title="File Metadata & Forensics Inspector",
        version="8.0.0",
        docs_url="/docs" if _docs_enabled else None,
        redoc_url="/redoc" if _docs_enabled else None,
        openapi_url="/openapi.json" if _docs_enabled else None,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=_load_allowed_scan_origins(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-CSRF-Token", "X-Teacher-Scan-Token"],
    )
else:
    app = None

AI_TOOL_SIGNATURES = [
    "python-docx",
    "docx",
    "reportlab",
    "weasyprint",
    "pypdf",
    "fpdf",
    "libreoffice",
    "pandoc",
    "pdftex",
    "xelatex",
    "lualatex",
    "latex",
    "overleaf",
    "claude",
    "anthropic",
    "puppeteer",
    "chromium",
    "wkhtmltopdf",
    "typst",
]

PDF_EDITOR_SIGNATURES = [
    "ilovepdf",
    "smallpdf",
    "sejda",
    "pdfescape",
    "canva",
    "sodapdf",
    "pdf24",
    "foxit",
    "nitro",
    "pdf-xchange",
    "acrobat",
    "wps",
    "camscanner",
    "docfly",
    "pdffiller",
    "xodo",
    "pdfelement",
    "updf",
]

GENERIC_PLACEHOLDER_NAMES = {
    "",
    "un-named",
    "unnamed",
    "unknown",
    "user",
    "admin",
    "administrator",
    "default",
    "owner",
    "author",
    "student",
    "guest",
    "windows user",
    "microsoft",
    "microsoft office user",
    "hp",
    "dell",
    "lenovo",
    "asus",
    "acer",
    "apple",
    "macbook",
    "pc",
    "laptop",
    "python-docx",
    "libreoffice",
    "root",
    "aws",
    "amazon",
}

MAGIC_SIGNATURES = [
    (b"%PDF-", "PDF Document (%PDF-)"),
    (b"PK\x03\x04", "ZIP Archive / OOXML Office Document (PK..)"),
    (b"\x89PNG\r\n\x1a\n", "PNG Image"),
    (b"\xff\xd8\xff", "JPEG Image"),
    (b"GIF87a", "GIF87a Image"),
    (b"GIF89a", "GIF89a Image"),
    (b"RIFF", "RIFF Container (WAV / AVI / WebP)"),
    (b"ID3", "MP3 Audio (ID3v2)"),
    (b"\x1f\x8b\x08", "GZIP Compressed Archive"),
    (b"Rar!\x1a\x07", "RAR Archive"),
    (b"7z\xbc\xaf\x27\x1c", "7-Zip Archive"),
    (b"\x7fELF", "ELF Executable (Linux)"),
    (b"MZ", "PE/COFF Executable (Windows EXE/DLL)"),
    (b"SQLite format 3\x00", "SQLite 3 Database"),
    (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", "Legacy MS Office OLE2 Compound File"),
]


def format_bytes(size: int) -> str:
    original = size
    if original < 1024:
        return f"{original} B"
    val = float(original)
    for unit in ["KB", "MB", "GB", "TB"]:
        val /= 1024.0
        if val < 1024.0:
            return f"{val:.2f} {unit} ({original:,} bytes)"
    return f"{val:.2f} PB ({original:,} bytes)"


def shannon_entropy(data: bytes) -> float:
    if not data:
        return 0.0
    counts = Counter(data)
    length = len(data)
    entropy = -sum((c / length) * math.log2(c / length) for c in counts.values())
    return round(entropy, 4)


def detect_magic(data: bytes) -> str:
    for sig, label in MAGIC_SIGNATURES:
        if data.startswith(sig):
            if sig == b"RIFF" and len(data) >= 12:
                subtype = data[8:12].decode("ascii", errors="replace")
                return f"RIFF Container ({subtype})"
            return label
    if len(data) >= 12 and data[4:8] == b"ftyp":
        brand = data[8:12].decode("ascii", errors="replace")
        return f"ISO Base Media / MP4 ({brand})"
    return "Unknown / Plain Text or Custom Binary"


def make_hex_dump(data: bytes, max_bytes: int = 512) -> str:
    chunk = data[:max_bytes]
    lines = []
    for offset in range(0, len(chunk), 16):
        row = chunk[offset : offset + 16]
        hex_part = " ".join(f"{b:02X}" for b in row).ljust(47)
        ascii_part = "".join(chr(b) if 32 <= b <= 126 else "." for b in row)
        lines.append(f"{offset:08X}  {hex_part}  |{ascii_part}|")
    if len(data) > max_bytes:
        lines.append(f"... ({len(data) - max_bytes:,} more bytes omitted)")
    return "\n".join(lines)


def parse_iso_timestamp(ts: str) -> Optional[datetime]:
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return None


def parse_pdf_date(pdf_date: str) -> Optional[datetime]:
    if not pdf_date:
        return None
    m = re.match(r"D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})", pdf_date.strip())
    if not m:
        return None
    try:
        y, mo, d, h, mi, s = [int(x) for x in m.groups()]
        return datetime(y, mo, d, h, mi, s, tzinfo=timezone.utc)
    except ValueError:
        return None


def normalize_name(name: str) -> str:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", (name or "").lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def is_generic_name(name: str) -> bool:
    norm = normalize_name(name)
    return not norm or norm in GENERIC_PLACEHOLDER_NAMES


def names_match(name_a: str, name_b: str) -> bool:
    a = normalize_name(name_a)
    b = normalize_name(name_b)
    if not a or not b:
        return True
    if a == b or a.replace(" ", "") == b.replace(" ", ""):
        return True
    tokens_a = a.split()
    tokens_b = b.split()
    set_a, set_b = set(tokens_a), set(tokens_b)
    if set_a.issubset(set_b) or set_b.issubset(set_a):
        return True
    if len(tokens_a) >= 2 and len(tokens_b) >= 2:
        if tokens_a[-1] == tokens_b[-1] and tokens_a[0][0] == tokens_b[0][0]:
            return True
    return False


def extract_path_usernames(text: str) -> Set[str]:
    found: Set[str] = set()
    patterns = [
        r"(?:[A-Za-z]:)?\\Users\\([^\\/\r\n\"'<>]+)\\",
        r"(?:/Users/|/home/)([^\\/\r\n\"'<>]+)/",
    ]
    for pat in patterns:
        for match in re.findall(pat, text):
            if not is_generic_name(match):
                found.add(match.strip())
    return found


def extract_aws_account_ids(text: str) -> Set[str]:
    ids: Set[str] = set()
    patterns = [
        r"arn:aws[a-z-]*:[a-z0-9-]+:[a-z0-9-]*:(\d{12}):",
        r"SourceAccount[\"'\s:=]+(\d{12})",
        r"\((\d{12})\)",
    ]
    for pat in patterns:
        for m in re.findall(pat, text):
            ids.add(m)
    return ids


def extract_screenshot_identities(text: str) -> Set[str]:
    """
    Extracts probable user/account owner names and handles visible inside screenshots:
      - AWS Console header: 'Artik Patel (533328366074)'
      - Dashboard greetings: 'Good afternoon, Artik Patel!' / 'Welcome back, Name'
      - Initials badge + full name: 'AP Artik Patel'
      - GitHub owner/repo pattern: 'username-hub / RepoName' or 'github.com/username'
      - Terraform Cloud approval line: 'Handle a few seconds ago Approved'
    """
    names: Set[str] = set()
    patterns = [
        r"([A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20}){1,2})\s*\(\d{12}\)",
        r"(?:Good\s+(?:morning|afternoon|evening)|Welcome(?:\s+back)?|Hello)[^\w\n]{0,8},\s*([A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20}){1,2})",
        r"\b([A-Za-z][A-Za-z0-9_-]{3,30})\s+(?:a few seconds ago|minutes? ago|hours? ago)\s+Approved\b",
        r"github\.com/([A-Za-z0-9][A-Za-z0-9-]{2,38})/",
    ]
    for pat in patterns:
        for m in re.findall(pat, text):
            cand = m.strip()
            if not is_generic_name(cand):
                names.add(cand)
    return names


def ocr_image_bytes(img_bytes: bytes) -> str:
    if not OCR_BACKEND or not img_bytes:
        return ""
    try:
        if OCR_BACKEND == "rapidocr-onnxruntime":
            engine = _get_rapid_ocr()
            if engine is None:
                return ""
            result, _ = engine(img_bytes)
            if not result:
                return ""
            return " ".join(str(item[1]) for item in result if len(item) >= 2).strip()
        if OCR_BACKEND == "pytesseract" and HAS_PILLOW:
            import pytesseract

            pil_img = Image.open(io.BytesIO(img_bytes))
            return re.sub(r"\s+", " ", pytesseract.image_to_string(pil_img)).strip()
    except Exception:
        return ""
    return ""


def _bbox_area(b: Tuple[float, float, float, float]) -> float:
    return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])


def _bbox_intersection(
    a: Tuple[float, float, float, float], b: Tuple[float, float, float, float]
) -> float:
    ix0 = max(a[0], b[0])
    iy0 = max(a[1], b[1])
    ix1 = min(a[2], b[2])
    iy1 = min(a[3], b[3])
    return max(0.0, ix1 - ix0) * max(0.0, iy1 - iy0)


def _local_tag(elem: ET.Element) -> str:
    return elem.tag.split("}")[-1] if "}" in elem.tag else elem.tag


def _iter_skip_tags(elem: ET.Element, skip_tags: Set[str]):
    if _local_tag(elem) in skip_tags:
        return
    yield elem
    for child in elem:
        yield from _iter_skip_tags(child, skip_tags)


def _image_dimensions_from_bytes(img_bytes: bytes) -> Optional[Tuple[int, int]]:
    if HAS_PILLOW:
        try:
            with Image.open(io.BytesIO(img_bytes)) as im:
                return (im.width, im.height)
        except Exception:
            pass
    if img_bytes.startswith(b"\x89PNG\r\n\x1a\n") and len(img_bytes) >= 24:
        w, h = struct.unpack(">II", img_bytes[16:24])
        return (w, h)
    return None


def _is_cropped_header_strip(w_px: int, h_px: int, w_in: float, h_in: float) -> bool:
    """Detects ultra-wide thin cropped strips (e.g., AWS Console header bar or Gmail search bar)."""
    if w_px >= 300 and h_px > 0 and h_px <= 180 and (w_px / h_px) >= 6.0:
        return True
    if w_in >= 2.5 and h_in > 0 and h_in <= 0.85 and (w_in / h_in) >= 6.0:
        return True
    return False


def add_signal(
    signals: List[Dict[str, Any]],
    category: str,
    name: str,
    points: int,
    detail: str,
    warnings: Optional[List[str]] = None,
) -> None:
    signals.append(
        {
            "category": category,
            "signal": name,
            "points": points,
            "detail": detail,
            "details": detail,
        }
    )
    if warnings is not None and points >= 20:
        warnings.append(f"[{category} +{points}pts] {detail}")


def evaluate_screenshot_identity_conflicts(
    screenshot_names: Set[str],
    aws_ids: Set[str],
    authorship: Dict[str, Any],
    report_dict: Dict[str, Any],
    signals: List[Dict[str, Any]],
    warnings: List[str],
) -> None:
    """
    Smart identity cross-check for both PDF and DOCX screenshots:
      - 2+ conflicting AWS Account IDs -> High-confidence Content Conflict (+55)
      - 2+ distinct user identities across screenshots -> Content Conflict (+45)
      - 1 user identity in screenshots that differs from Original Author:
          * If LastModifiedBy IS recorded and matches that screenshot user -> confirms template reuse (0 extra pts)
          * Otherwise (no LastModifiedBy, or matches neither) -> Content Conflict (+35)
    """
    if aws_ids:
        report_dict["AWS Account IDs Detected (Text/OCR)"] = ", ".join(sorted(aws_ids))
        if len(aws_ids) >= 2:
            add_signal(
                signals,
                "Content Conflict",
                "Conflicting AWS Account IDs",
                55,
                f"Multiple AWS Account IDs found in the same document ({', '.join(sorted(aws_ids))}) — strong indicator of mixed/edited screenshots.",
                warnings,
            )

    if not screenshot_names:
        return

    report_dict["Identities Visible Inside Screenshots (OCR/Text)"] = ", ".join(sorted(screenshot_names))

    # Group distinct person/handle identities using fuzzy matching
    distinct_groups: List[str] = []
    for cand in sorted(screenshot_names):
        if not any(names_match(cand, existing) for existing in distinct_groups):
            distinct_groups.append(cand)

    if len(distinct_groups) >= 2:
        add_signal(
            signals,
            "Content Conflict",
            "Multiple Distinct User Identities Across Screenshots",
            45,
            f"Screenshots contain multiple unrelated account names/handles ({', '.join(distinct_groups)}) in the same document.",
            warnings,
        )
        return

    # Single identity found inside screenshots
    found_name = distinct_groups[0]
    orig_author = (authorship.get("author") or "").strip()
    last_editor = (authorship.get("last_modified_by") or "").strip()

    if not is_generic_name(orig_author) and not names_match(orig_author, found_name):
        if not is_generic_name(last_editor) and names_match(last_editor, found_name):
            report_dict["Screenshot Identity Note"] = (
                f"Screenshot user '{found_name}' matches Last Modified By '{last_editor}' "
                f"(different from Original Author '{orig_author}' — consistent with reusing a template if layers are clean)."
            )
        else:
            add_signal(
                signals,
                "Content Conflict",
                "Screenshot Account Name vs Document Author Mismatch",
                35,
                f"Document Author is '{orig_author}', but embedded screenshots belong to '{found_name}'.",
                warnings,
            )


def compute_forensic_verdict(
    signals: List[Dict[str, Any]],
    indicators: List[str],
    sections: Dict[str, Dict[str, Any]],
) -> Tuple[str, str, int]:
    raw_score = sum(s["points"] for s in signals)
    risk_score = min(100, raw_score)

    categories_hit = {s["category"] for s in signals}
    has_visual_tampering = "Visual Tampering" in categories_hit
    has_content_conflict = "Content Conflict" in categories_hit
    has_post_edit = "Post-Export Editing" in categories_hit
    has_authorship_only = bool(signals) and categories_hit.issubset({"Authorship / Template"})

    breakdown: Dict[str, Any] = {
        "Overall Tampering / Copy Risk Score": f"{risk_score} / 100",
        "Triggered Categories": ", ".join(sorted(categories_hit)) if categories_hit else "None",
    }
    if signals:
        for idx, s in enumerate(signals, 1):
            breakdown[f"Signal {idx} [{s['category']} +{s['points']}]"] = f"{s['signal']}: {s['detail']}"
    else:
        breakdown["Checks Summary"] = "All authorship, visual layering, and identity checks passed."

    if risk_score >= 60 or (has_visual_tampering and risk_score >= 45) or (has_content_conflict and risk_score >= 50):
        verdict = f"High Risk — Copied / Visually Tampered Work (Score {risk_score}/100)"
        badge = "alert"
    elif has_authorship_only and risk_score < 40:
        verdict = f"Template / Format Reused — Content Appears Original (Score {risk_score}/100)"
        badge = "warn"
        breakdown["Interpretation"] = (
            "Original author differs from the last editor, but NO stacked images, visual cover-ups, "
            "or conflicting account/content traces were found. Consistent with legitimately reusing a shared format."
        )
    elif risk_score >= 25 or has_visual_tampering or has_post_edit or has_content_conflict:
        verdict = f"Suspicious — Manual Review Recommended (Score {risk_score}/100)"
        badge = "warn"
    elif indicators:
        verdict = f"Automated / AI Tool Footprint Detected (Risk Score {risk_score}/100)"
        badge = "warn"
    else:
        verdict = f"Original / Clean — No Tampering Detected (Score {risk_score}/100)"
        badge = "ok"

    sections["Forensic Risk Verdict Breakdown"] = breakdown
    return verdict, badge, risk_score


def _extract_pic_elements(
    drawing_node: ET.Element,
    rel_map: Dict[str, str],
    container_id: str,
    para_id: int,
    page: int,
) -> List[Dict[str, Any]]:
    kind = _local_tag(drawing_node)
    behind_doc = drawing_node.attrib.get("behindDoc", "0") == "1"

    outer_cx, outer_cy = 0, 0
    outer_x: Optional[int] = None
    outer_y: Optional[int] = None
    has_group = False

    for sub in _iter_skip_tags(drawing_node, {"Fallback", "txbxContent"}):
        t = _local_tag(sub)
        if t == "wgp":
            has_group = True
        elif t == "extent" and outer_cx == 0 and outer_cy == 0:
            try:
                outer_cx = int(sub.attrib.get("cx", "0"))
                outer_cy = int(sub.attrib.get("cy", "0"))
            except ValueError:
                pass
        elif t == "positionH" and outer_x is None:
            for ch in sub:
                if _local_tag(ch) == "posOffset" and ch.text:
                    try:
                        outer_x = int(ch.text.strip())
                    except ValueError:
                        pass
        elif t == "positionV" and outer_y is None:
            for ch in sub:
                if _local_tag(ch) == "posOffset" and ch.text:
                    try:
                        outer_y = int(ch.text.strip())
                    except ValueError:
                        pass

    results: List[Dict[str, Any]] = []
    pic_nodes = [el for el in _iter_skip_tags(drawing_node, {"Fallback", "txbxContent"}) if _local_tag(el) == "pic"]

    if pic_nodes:
        for pic in pic_nodes:
            rid = ""
            pic_cx, pic_cy = 0, 0
            pic_x: Optional[int] = None
            pic_y: Optional[int] = None
            for sub in _iter_skip_tags(pic, {"Fallback"}):
                st = _local_tag(sub)
                if st == "blip" and not rid:
                    for ak, av in sub.attrib.items():
                        if ak.endswith("}embed") or ak.endswith("}link") or ak in ("embed", "link"):
                            rid = av
                            break
                elif st == "off" and pic_x is None:
                    try:
                        pic_x = int(sub.attrib.get("x", "0"))
                        pic_y = int(sub.attrib.get("y", "0"))
                    except ValueError:
                        pass
                elif st == "ext" and pic_cx == 0 and pic_cy == 0:
                    try:
                        pic_cx = int(sub.attrib.get("cx", "0"))
                        pic_cy = int(sub.attrib.get("cy", "0"))
                    except ValueError:
                        pass
            if not rid:
                continue

            cx = pic_cx if (has_group and pic_cx > 0) else (outer_cx or pic_cx)
            cy = pic_cy if (has_group and pic_cy > 0) else (outer_cy or pic_cy)
            px = pic_x if (has_group and pic_x is not None) else outer_x
            py = pic_y if (has_group and pic_y is not None) else outer_y

            w_in = round(cx / EMU_PER_INCH, 2) if cx else 0.0
            h_in = round(cy / EMU_PER_INCH, 2) if cy else 0.0
            results.append(
                {
                    "page": page,
                    "kind": "grouped" if has_group else kind,
                    "behind_doc": behind_doc,
                    "rid": rid,
                    "target": rel_map.get(rid, rid),
                    "w_in": w_in,
                    "h_in": h_in,
                    "area_in2": round(w_in * h_in, 2),
                    "pos_x_in": round(px / EMU_PER_INCH, 2) if px is not None else None,
                    "pos_y_in": round(py / EMU_PER_INCH, 2) if py is not None else None,
                    "container_id": f"{container_id}:grp" if has_group else container_id,
                    "para_id": para_id,
                }
            )
    else:
        for sub in _iter_skip_tags(drawing_node, {"Fallback", "txbxContent"}):
            if _local_tag(sub) == "blip":
                rid = ""
                for ak, av in sub.attrib.items():
                    if ak.endswith("}embed") or ak.endswith("}link") or ak in ("embed", "link"):
                        rid = av
                        break
                if rid:
                    w_in = round(outer_cx / EMU_PER_INCH, 2) if outer_cx else 0.0
                    h_in = round(outer_cy / EMU_PER_INCH, 2) if outer_cy else 0.0
                    results.append(
                        {
                            "page": page,
                            "kind": kind,
                            "behind_doc": behind_doc,
                            "rid": rid,
                            "target": rel_map.get(rid, rid),
                            "w_in": w_in,
                            "h_in": h_in,
                            "area_in2": round(w_in * h_in, 2),
                            "pos_x_in": round(outer_x / EMU_PER_INCH, 2) if outer_x is not None else None,
                            "pos_y_in": round(outer_y / EMU_PER_INCH, 2) if outer_y is not None else None,
                            "container_id": container_id,
                            "para_id": para_id,
                        }
                    )
    return results


def _scan_docx_visual_layers(
    doc_root: ET.Element,
    rel_map: Dict[str, str],
    zf: zipfile.ZipFile,
    zip_names: List[str],
    app_pages: Optional[int],
    authorship: Dict[str, Any],
    doc_aws_ids: Set[str],
    sections: Dict[str, Dict[str, Any]],
    signals: List[Dict[str, Any]],
    warnings: List[str],
) -> None:
    body = None
    for ch in doc_root:
        if _local_tag(ch) == "body":
            body = ch
            break
    if body is None:
        return

    current_page = 1
    # Document-level break collapse: prevents br[page] in para N + lastRenderedPageBreak in para N+1 from adding 2 pages!
    pending_page_break = False
    saw_any_content_on_page = False

    non_image_shapes = 0
    textbox_count = 0
    para_seq = 0
    img_instance_seq = 0
    images_by_page: Dict[int, List[Dict[str, Any]]] = {}

    media_cache: Dict[str, Dict[str, Any]] = {}
    aws_ids_found: Set[str] = set(doc_aws_ids)
    screenshot_names_found: Set[str] = set()
    ocr_scans_done = 0

    def analyze_media_target(target: str) -> Dict[str, Any]:
        nonlocal ocr_scans_done
        if target in media_cache:
            return media_cache[target]

        info: Dict[str, Any] = {"w_px": 0, "h_px": 0, "aspect": 0.0, "sha12": "", "ocr_ids": [], "ocr_names": [], "png_tags": []}
        media_path = f"word/{target}" if not target.startswith("word/") else target
        if media_path in zip_names:
            raw = zf.read(media_path)
            info["size_human"] = format_bytes(len(raw))
            info["sha12"] = hashlib.sha256(raw).hexdigest()[:12]
            dims = _image_dimensions_from_bytes(raw)
            if dims:
                info["w_px"], info["h_px"] = dims
                if dims[1] > 0:
                    info["aspect"] = round(dims[0] / dims[1], 2)
            if raw.startswith(b"\x89PNG\r\n\x1a\n"):
                chunks = inspect_png_chunks(raw)
                if chunks:
                    info["png_tags"] = [f"{k}={str(v)[:40]}" for k, v in list(chunks.items())[:4]]

            if OCR_BACKEND and ocr_scans_done < 20:
                ocr_txt = ocr_image_bytes(raw)
                ocr_scans_done += 1
                if ocr_txt:
                    found_ids = extract_aws_account_ids(ocr_txt)
                    found_names = extract_screenshot_identities(ocr_txt)
                    info["ocr_ids"] = sorted(found_ids)
                    info["ocr_names"] = sorted(found_names)
                    aws_ids_found.update(found_ids)
                    screenshot_names_found.update(found_names)

        media_cache[target] = info
        return info

    def record_image(img_info: Dict[str, Any]):
        nonlocal img_instance_seq
        img_instance_seq += 1
        img_info["inst_id"] = img_instance_seq
        pg = img_info["page"]
        m_info = analyze_media_target(img_info["target"])
        img_info["w_px"] = m_info["w_px"]
        img_info["h_px"] = m_info["h_px"]
        img_info["aspect"] = m_info["aspect"]
        img_info["sha12"] = m_info["sha12"]
        if m_info["w_px"] and m_info["h_px"]:
            img_info["px"] = f"{m_info['w_px']}x{m_info['h_px']}px"
        images_by_page.setdefault(pg, []).append(img_info)

    def trigger_page_break():
        nonlocal current_page, pending_page_break, saw_any_content_on_page
        # Only advance if we actually saw content on the current page and haven't just broken
        if saw_any_content_on_page and not pending_page_break:
            current_page += 1
            pending_page_break = True
            saw_any_content_on_page = False

    def mark_content_seen():
        nonlocal pending_page_break, saw_any_content_on_page
        saw_any_content_on_page = True
        pending_page_break = False

    def handle_drawing(drawing_node: ET.Element, container_id: str, para_id: int, pg: int):
        nonlocal non_image_shapes, textbox_count
        direct_imgs = _extract_pic_elements(drawing_node, rel_map, container_id, para_id, pg)
        for im in direct_imgs:
            record_image(im)

        txbxs = [el for el in _iter_skip_tags(drawing_node, {"Fallback"}) if _local_tag(el) == "txbxContent"]
        if txbxs:
            for txbx in txbxs:
                textbox_count += 1
                sub_cid = f"txbx:{textbox_count}"
                for child in txbx:
                    walk_block(child, inside_textbox=True, container_id=sub_cid, forced_page=pg)
        elif not direct_imgs and _local_tag(drawing_node) == "anchor":
            non_image_shapes += 1

    def walk_block(node: ET.Element, inside_textbox: bool = False, container_id: str = "body", forced_page: Optional[int] = None):
        nonlocal para_seq
        tag = _local_tag(node)
        if tag == "Fallback":
            return

        if tag == "p":
            para_seq += 1
            my_para_id = para_seq

            if not inside_textbox:
                for ch in node:
                    if _local_tag(ch) == "pPr":
                        for ppr_ch in ch:
                            if _local_tag(ppr_ch) == "pageBreakBefore":
                                val = ppr_ch.attrib.get("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}val", "1")
                                if val not in ("0", "false"):
                                    trigger_page_break()
                        break

            def walk_p_children(el: ET.Element):
                et = _local_tag(el)
                if et == "Fallback":
                    return
                if et == "lastRenderedPageBreak" and not inside_textbox:
                    trigger_page_break()
                    return
                if et == "br" and not inside_textbox and any(v == "page" for v in el.attrib.values()):
                    trigger_page_break()
                    return
                if et == "t" and (el.text or "").strip():
                    if not inside_textbox:
                        mark_content_seen()
                    return
                if et in ("inline", "anchor"):
                    if not inside_textbox:
                        mark_content_seen()
                    pg = forced_page if forced_page is not None else (min(current_page, app_pages) if app_pages else current_page)
                    handle_drawing(el, container_id, my_para_id, pg)
                    return
                for ch in el:
                    walk_p_children(ch)

            for ch in node:
                walk_p_children(ch)
            return

        for ch in node:
            walk_block(ch, inside_textbox=inside_textbox, container_id=container_id, forced_page=forced_page)

    walk_block(body, inside_textbox=False, container_id="body", forced_page=None)

    estimated_pages = min(current_page, app_pages) if app_pages else current_page
    all_images = [img for plist in images_by_page.values() for img in plist]
    inline_images = [img for img in all_images if img["kind"] == "inline"]
    floating_front_images = [img for img in all_images if img["kind"] in ("anchor", "grouped") and not img["behind_doc"]]
    floating_behind_images = [img for img in all_images if img["kind"] == "anchor" and img["behind_doc"]]

    # Per-page & per-container analysis with instance-level deduplication (no double counting!)
    page_map: Dict[str, Any] = {}
    flagged_instances: Dict[int, Dict[str, Any]] = {}  # inst_id -> primary reason dict
    multi_screenshot_boxes: List[Dict[str, Any]] = []
    cropped_strip_events: List[Dict[str, Any]] = []
    geometric_overlap_count = 0
    co_container_float_count = 0

    for pg in sorted(images_by_page.keys()):
        pimgs = images_by_page[pg]
        page_flags: List[str] = []

        # A) Geometric overlap between floating/grouped images (deduplicated per inst_id)
        floats_with_pos = [
            im for im in pimgs
            if im["kind"] in ("anchor", "grouped")
            and im["pos_x_in"] is not None
            and im["pos_y_in"] is not None
            and im["w_in"] > 0
            and im["h_in"] > 0
        ]
        overlaps_by_inst: Dict[int, List[str]] = {}
        for i in range(len(floats_with_pos)):
            a = floats_with_pos[i]
            box_a = (a["pos_x_in"], a["pos_y_in"], a["pos_x_in"] + a["w_in"], a["pos_y_in"] + a["h_in"])
            area_a = _bbox_area(box_a)
            for j in range(i + 1, len(floats_with_pos)):
                b = floats_with_pos[j]
                box_b = (b["pos_x_in"], b["pos_y_in"], b["pos_x_in"] + b["w_in"], b["pos_y_in"] + b["h_in"])
                area_b = _bbox_area(box_b)
                smaller, larger = (a, b) if area_a <= area_b else (b, a)
                s_area = min(area_a, area_b)
                if s_area <= 0:
                    continue
                overlap = _bbox_intersection(box_a, box_b) / s_area
                if overlap >= 0.50:
                    overlaps_by_inst.setdefault(smaller["inst_id"], []).append(
                        f"{larger['target']} ({round(overlap*100, 1)}%)"
                    )

        for inst_id, targets_hit in overlaps_by_inst.items():
            im = next(x for x in pimgs if x["inst_id"] == inst_id)
            geometric_overlap_count += 1
            flagged_instances[inst_id] = {"page": pg, "target": im["target"], "kind": "overlap"}
            page_flags.append(
                f"STACKED OVERLAP ({im['target']} {im['w_in']}x{im['h_in']}in over {', '.join(targets_hit)})"
            )

        # B) Container (textbox/group) & same-paragraph multi-image checks
        by_container: Dict[str, List[Dict[str, Any]]] = {}
        by_para: Dict[int, List[Dict[str, Any]]] = {}
        for im in pimgs:
            if im["container_id"] != "body":
                by_container.setdefault(im["container_id"], []).append(im)
            else:
                by_para.setdefault(im["para_id"], []).append(im)

        for group_label, grouped_dict in (("textbox", by_container), ("paragraph", by_para)):
            for gid, gimgs in grouped_dict.items():
                if len(gimgs) < 2:
                    continue
                floating_in_group = [im for im in gimgs if im["kind"] in ("anchor", "grouped") and not im["behind_doc"]]
                if floating_in_group:
                    for fl in floating_in_group:
                        if fl["inst_id"] not in flagged_instances:
                            co_container_float_count += 1
                            flagged_instances[fl["inst_id"]] = {"page": pg, "target": fl["target"], "kind": "float_co_box"}
                            page_flags.append(
                                f"FLOATING OVERLAY IN {group_label.upper()} ({fl['target']} {fl['w_in']}x{fl['h_in']}in floating in {gid} with {len(gimgs)-1} other image(s))"
                            )
                else:
                    # All inline inside the SAME textbox or SAME paragraph:
                    # 1) Check for cropped thin strips or small patches alongside screenshots
                    large_in_g = [im for im in gimgs if im["area_in2"] >= 3.0]
                    strips_or_small = [
                        im for im in gimgs
                        if _is_cropped_header_strip(im["w_px"], im["h_px"], im["w_in"], im["h_in"])
                        or im["area_in2"] < 2.5
                        or im["h_in"] <= 0.85
                    ]
                    if large_in_g and strips_or_small:
                        for sp in strips_or_small:
                            if sp["inst_id"] not in flagged_instances:
                                flagged_instances[sp["inst_id"]] = {"page": pg, "target": sp["target"], "kind": "inline_strip"}
                                cropped_strip_events.append({"page": pg, "target": sp["target"], "px": sp.get("px", "")})
                                page_flags.append(
                                    f"CROPPED STRIP / PATCH IN {gid} ({sp['target']} {sp.get('px', '')}, aspect {sp['aspect']}:1 alongside screenshot)"
                                )
                    # 2) Check for 2+ FULL-SIZE screenshots packed into a single template output box / paragraph
                    elif len(large_in_g) >= 2:
                        names_str = ", ".join(x["target"] for x in large_in_g)
                        multi_screenshot_boxes.append({"page": pg, "box": gid, "count": len(large_in_g), "targets": names_str})
                        page_flags.append(
                            f"MULTI-SCREENSHOT BOX ({len(large_in_g)} full-size screenshots packed in {gid}: {names_str})"
                        )

        # C) Thin cropped header/name strip anywhere on Page 2+ (excludes Page 1 university template banner!)
        large_on_page = [im for im in pimgs if im["area_in2"] >= 3.0]
        if pg >= 2 and large_on_page:
            for im in pimgs:
                if im["inst_id"] in flagged_instances:
                    continue
                is_strip = _is_cropped_header_strip(im["w_px"], im["h_px"], im["w_in"], im["h_in"])
                is_small_float = im["kind"] in ("anchor", "grouped") and not im["behind_doc"] and (im["area_in2"] < 3.5 or im["h_in"] <= 1.0)
                if is_strip or is_small_float:
                    flagged_instances[im["inst_id"]] = {"page": pg, "target": im["target"], "kind": "strip_or_patch"}
                    cropped_strip_events.append({"page": pg, "target": im["target"], "px": im.get("px", "")})
                    label = "CROPPED HEADER/NAME STRIP" if is_strip else "SMALL FLOATING PATCH"
                    page_flags.append(
                        f"{label} ({im['target']} {im.get('px', '')}, {im['w_in']}x{im['h_in']}in, aspect {im['aspect']}:1)"
                    )

        desc_items = [
            f"{im['target']} ({im['kind']}@{im['container_id']}, {im['w_in']}x{im['h_in']}in{', ' + im['px'] if 'px' in im else ''})"
            for im in pimgs
        ]
        summary_str = f"{len(pimgs)} image(s): " + ", ".join(desc_items)
        if page_flags:
            page_map[f"Page {pg} [FLAGGED]"] = " | ".join(page_flags) + f" || {summary_str}"
        else:
            page_map[f"Page {pg}"] = f"Clean || {summary_str}"

    docx_visual: Dict[str, Any] = {
        "Document Pages (app.xml / Parsed)": f"{app_pages if app_pages else estimated_pages} (parsed breaks: {estimated_pages})",
        "Total Real Images (Deduplicated)": len(all_images),
        "Inline Images (Normal)": len(inline_images),
        "Floating / Grouped In-Front-Of-Text Images": len(floating_front_images),
        "Floating Behind-Text Images": len(floating_behind_images),
        "Textbox Containers Scanned": textbox_count,
        "Non-Image Shapes (Ignored)": non_image_shapes,
        "Geometric Stacked Image Overlaps": geometric_overlap_count,
        "Floating Images Sharing Box/Paragraph With Screenshots": co_container_float_count,
        "Cropped Thin Header/Name Strips Detected": len(cropped_strip_events),
        "Multi-Screenshot Template Boxes Detected": len(multi_screenshot_boxes),
        "Screenshot OCR Engine": (
            f"Active ({OCR_BACKEND}, scanned {ocr_scans_done} unique image(s))"
            if OCR_BACKEND
            else "Inactive — run 'pip install rapidocr-onnxruntime' to scan names & AWS IDs inside DOCX screenshots"
        ),
    }

    # Evaluate visual tampering score (deduplicated across distinct image instances & multi-screenshot boxes)
    unique_flagged_count = len(flagged_instances)
    flagged_pages = sorted(
        {v["page"] for v in flagged_instances.values()} | {b["page"] for b in multi_screenshot_boxes}
    )

    if unique_flagged_count > 0:
        target_counts = Counter(v["target"] for v in flagged_instances.values())
        top_target, top_repeats = target_counts.most_common(1)[0]
        docx_visual["Flagged Pages"] = ", ".join(str(p) for p in flagged_pages)
        docx_visual["Flagged Overlay / Strip Images"] = ", ".join(
            f"{t} ({c}x)" if c > 1 else t for t, c in target_counts.most_common(8)
        )

        pts = 65 if (geometric_overlap_count > 0 or unique_flagged_count >= 2 or top_repeats >= 2) else 40
        add_signal(
            signals,
            "Visual Tampering",
            "Stacked / Overlaid Images or Cropped Strips in DOCX",
            pts,
            f"Detected {unique_flagged_count} distinct overlaid/cropped image(s) across page(s) {flagged_pages} "
            f"(flagged files: {', '.join(t for t, _ in target_counts.most_common(5))}).",
            warnings,
        )

    if multi_screenshot_boxes:
        mpages = sorted({b["page"] for b in multi_screenshot_boxes})
        add_signal(
            signals,
            "Visual Tampering",
            "Multiple Full-Size Screenshots Packed in Single Output Box",
            30 if len(multi_screenshot_boxes) >= 2 else 20,
            f"{len(multi_screenshot_boxes)} template box(es) on page(s) {mpages} hold 2+ full-size screenshots stacked/packed together.",
            warnings,
        )

    # Evaluate DOCX screenshot identity / AWS Account ID conflicts
    evaluate_screenshot_identity_conflicts(
        screenshot_names_found, aws_ids_found, authorship, docx_visual, signals, warnings
    )

    sections["Visual Tampering & Overlay Forensics"] = docx_visual
    if page_map:
        sections["DOCX Page-by-Page Image & Layer Map"] = page_map

    # Build Embedded Media Forensics summary card
    if media_cache:
        media_report: Dict[str, Any] = {}
        for target, m in sorted(media_cache.items()):
            parts = []
            if m["w_px"] and m["h_px"]:
                parts.append(f"{m['w_px']}x{m['h_px']}px (ratio {m['aspect']}:1)")
            if m.get("size_human"):
                parts.append(m["size_human"])
            if m["sha12"]:
                parts.append(f"sha256:{m['sha12']}")
            if m["ocr_ids"]:
                parts.append(f"AWS_IDs={','.join(m['ocr_ids'])}")
            if m["ocr_names"]:
                parts.append(f"Names={','.join(m['ocr_names'])}")
            if m["png_tags"]:
                parts.append(f"PNG_Meta=[{'; '.join(m['png_tags'])}]")
            media_report[target] = " | ".join(parts) if parts else "Unreadable media entry"
        sections["Embedded Media Forensics (word/media)"] = media_report


def detect_pdf_visual_tampering(
    data: bytes,
    authorship: Dict[str, Any],
    sections: Dict[str, Dict[str, Any]],
    signals: List[Dict[str, Any]],
    warnings: List[str],
) -> None:
    tamper_report: Dict[str, Any] = {}
    page_map: Dict[str, Any] = {}
    aws_ids_found: Set[str] = set()
    screenshot_names_found: Set[str] = set()

    if not HAS_PYMUPDF:
        tamper_report["Visual Overlay Engine"] = "Disabled — install PyMuPDF with: pip install pymupdf"
        sections["Visual Tampering & Overlay Forensics"] = tamper_report
        return

    try:
        doc = fitz.open(stream=data, filetype="pdf")
    except Exception as exc:
        warnings.append(f"PyMuPDF could not open PDF for overlay scan: {exc}")
        return

    image_overlays: List[Dict[str, Any]] = []
    annot_overlays: List[Dict[str, Any]] = []
    coverup_rects: List[Dict[str, Any]] = []
    cobox_patches: List[Dict[str, Any]] = []
    patch_hash_counts: Counter = Counter()
    ocr_cache: Dict[str, str] = {}
    drawn_xrefs: Set[int] = set()
    total_images = 0
    ocr_scans_done = 0

    with doc:
        for page_idx, page in enumerate(doc):
            page_num = page_idx + 1
            page_text = page.get_text("text") or ""
            if page_text:
                aws_ids_found.update(extract_aws_account_ids(page_text))
                screenshot_names_found.update(extract_screenshot_identities(page_text))

            img_infos = page.get_image_info(xrefs=True)
            total_images += len(img_infos)

            frame_rects: List[Tuple[float, float, float, float]] = []
            try:
                for d in page.get_drawings() or []:
                    drect = tuple(d["rect"])
                    fw = drect[2] - drect[0]
                    fh = drect[3] - drect[1]
                    if fw >= 200 and fh >= 120 and fw * fh <= 420000:
                        frame_rects.append(drect)
            except Exception:
                pass

            large_images: List[Tuple[int, Tuple[float, float, float, float], float]] = []
            for idx, info in enumerate(img_infos):
                xref = info.get("xref", 0)
                if xref:
                    drawn_xrefs.add(xref)
                bbox = tuple(info["bbox"])
                area = _bbox_area(bbox)
                if area >= 6000:
                    large_images.append((idx, bbox, area))

                if OCR_BACKEND and xref and ocr_scans_done < 20:
                    try:
                        img_bytes = doc.extract_image(xref).get("image", b"")
                        if img_bytes:
                            ihash = hashlib.sha256(img_bytes).hexdigest()[:12]
                            if ihash not in ocr_cache:
                                ocr_txt = ocr_image_bytes(img_bytes)
                                ocr_cache[ihash] = ocr_txt
                                ocr_scans_done += 1
                                if ocr_txt:
                                    aws_ids_found.update(extract_aws_account_ids(ocr_txt))
                                    screenshot_names_found.update(extract_screenshot_identities(ocr_txt))
                    except Exception:
                        pass

            page_notes: List[str] = []
            seen_pairs: Set[Tuple[int, int]] = set()
            overlaid_indices: Set[int] = set()

            # 1. Image-on-Image stacking check (deduplicated per patch index on page)
            for base_idx, base_bbox, base_area in large_images:
                for top_idx, top_info in enumerate(img_infos):
                    if top_idx == base_idx:
                        continue
                    pair_key = (min(base_idx, top_idx), max(base_idx, top_idx))
                    if pair_key in seen_pairs:
                        continue

                    top_bbox = tuple(top_info["bbox"])
                    top_area = _bbox_area(top_bbox)
                    if top_area <= 0:
                        continue

                    smaller_area = min(base_area, top_area)
                    inter = _bbox_intersection(base_bbox, top_bbox)
                    overlap_ratio = inter / smaller_area
                    if overlap_ratio >= 0.65:
                        seen_pairs.add(pair_key)
                        patch_idx = top_idx if top_area <= base_area else base_idx
                        if patch_idx in overlaid_indices:
                            continue
                        overlaid_indices.add(patch_idx)
                        patch_info = img_infos[patch_idx]
                        patch_bbox = top_bbox if top_area <= base_area else base_bbox
                        other_bbox = base_bbox if top_area <= base_area else top_bbox

                        xref = patch_info.get("xref", 0)
                        patch_hash = f"xref:{xref}"
                        if xref:
                            try:
                                img_bytes = doc.extract_image(xref).get("image", b"")
                                if img_bytes:
                                    patch_hash = hashlib.sha256(img_bytes).hexdigest()[:12]
                            except Exception:
                                pass

                        patch_hash_counts[patch_hash] += 1
                        ev = {
                            "page": page_num,
                            "patch_hash": patch_hash,
                            "patch_size": f"{patch_bbox[2]-patch_bbox[0]:.0f}x{patch_bbox[3]-patch_bbox[1]:.0f}pt",
                            "base_size": f"{other_bbox[2]-other_bbox[0]:.0f}x{other_bbox[3]-other_bbox[1]:.0f}pt",
                            "overlap_pct": round(overlap_ratio * 100, 1),
                        }
                        image_overlays.append(ev)
                        page_notes.append(
                            f"STACKED IMAGE ({ev['patch_size']} over {ev['base_size']}, {ev['overlap_pct']}% overlap, hash {patch_hash})"
                        )

            # 2. Co-boxed small patch / cropped thin strip (0% overlap catch)
            if page_num >= 1 and len(img_infos) >= 2 and large_images:
                frame_groups: Dict[int, List[int]] = {}
                for idx, info in enumerate(img_infos):
                    ibbox = tuple(info["bbox"])
                    iarea = _bbox_area(ibbox)
                    if iarea <= 0:
                        continue
                    best_f_idx = None
                    best_f_area = float("inf")
                    for f_idx, frect in enumerate(frame_rects):
                        farea = _bbox_area(frect)
                        if farea < best_f_area and (_bbox_intersection(frect, ibbox) / iarea) >= 0.80:
                            best_f_idx = f_idx
                            best_f_area = farea
                    if best_f_idx is not None:
                        frame_groups.setdefault(best_f_idx, []).append(idx)

                flagged_cobox_idx: Set[int] = set()
                for f_idx, member_indices in frame_groups.items():
                    if len(member_indices) < 2:
                        continue
                    member_areas = [(i, _bbox_area(tuple(img_infos[i]["bbox"]))) for i in member_indices]
                    max_area = max(a for _, a in member_areas)
                    if max_area < 15000:
                        continue
                    for idx, area in member_areas:
                        if idx in overlaid_indices or idx in flagged_cobox_idx:
                            continue
                        bb = tuple(img_infos[idx]["bbox"])
                        w, h = bb[2] - bb[0], bb[3] - bb[1]
                        if area < max_area * 0.20 or (h <= 65 and area < max_area * 0.35) or (h > 0 and w / h >= 6.0):
                            flagged_cobox_idx.add(idx)
                            cobox_patches.append({"page": page_num, "size": f"{w:.0f}x{h:.0f}pt"})
                            page_notes.append(
                                f"SMALL PATCH / STRIP IN SAME FRAME ({w:.0f}x{h:.0f}pt inside same template box as screenshot)"
                            )

                if page_num >= 2 and not flagged_cobox_idx:
                    max_page_area = max(a for _, _, a in large_images)
                    if max_page_area >= 20000:
                        for idx, info in enumerate(img_infos):
                            if idx in overlaid_indices:
                                continue
                            bb = tuple(info["bbox"])
                            w, h = bb[2] - bb[0], bb[3] - bb[1]
                            area = w * h
                            if area > 400 and ((area < max_page_area * 0.15 and h <= 65) or (h > 0 and h <= 60 and w / h >= 6.0)):
                                cobox_patches.append({"page": page_num, "size": f"{w:.0f}x{h:.0f}pt"})
                                page_notes.append(
                                    f"CROPPED STRIP / PATCH ON SCREENSHOT PAGE ({w:.0f}x{h:.0f}pt alongside full-size screenshots)"
                                )

            # 3. PDF Annotation / Stamp overlays
            try:
                for annot in page.annots() or []:
                    atype = annot.type[1] if annot.type else "Annot"
                    if atype in ("Link",):
                        continue
                    arect = tuple(annot.rect)
                    aarea = _bbox_area(arect)
                    if aarea <= 0:
                        continue
                    for _, base_bbox, base_area in large_images:
                        if aarea < base_area * 0.70:
                            overlap = _bbox_intersection(base_bbox, arect) / aarea
                            if overlap >= 0.70:
                                annot_overlays.append({"page": page_num, "type": atype})
                                page_notes.append(f"ANNOTATION OVERLAY ({atype} over screenshot)")
                                break
            except Exception:
                pass

            # 4. Vector cover-up rectangle + text
            try:
                text_blocks = page.get_text("blocks") or []
                for d in page.get_drawings() or []:
                    if d.get("fill") is None:
                        continue
                    drect = tuple(d["rect"])
                    w = drect[2] - drect[0]
                    h = drect[3] - drect[1]
                    darea = w * h
                    if w < 25 or h < 7 or h > 110:
                        continue
                    for _, base_bbox, base_area in large_images:
                        if darea >= base_area * 0.25:
                            continue
                        if (_bbox_intersection(base_bbox, drect) / darea) >= 0.85:
                            overlaid_txt = []
                            for tb in text_blocks:
                                tbbox = (tb[0], tb[1], tb[2], tb[3])
                                tarea = _bbox_area(tbbox)
                                if tarea > 0 and (_bbox_intersection(drect, tbbox) / tarea) >= 0.50:
                                    tval = re.sub(r"\s+", " ", str(tb[4])).strip()
                                    if tval:
                                        overlaid_txt.append(tval)
                            if overlaid_txt:
                                snippet = " ".join(overlaid_txt)[:60]
                                coverup_rects.append({"page": page_num, "text": snippet})
                                page_notes.append(f"COVER-UP BOX + TEXT ('{snippet}' over screenshot)")
                            break
            except Exception:
                pass

            if page_notes:
                page_map[f"Page {page_num} [FLAGGED]"] = f"{len(img_infos)} image(s) | " + " ; ".join(page_notes)
            elif len(img_infos) > 0:
                page_map[f"Page {page_num}"] = f"{len(img_infos)} image(s) | Clean (no stacked overlays)"

        # 5. Hidden / Unrendered Image XObjects
        hidden_image_xrefs: List[int] = []
        try:
            for xref in range(1, doc.xref_length()):
                if xref in drawn_xrefs:
                    continue
                obj_str = doc.xref_object(xref, compressed=False)
                if "/Subtype /Image" in obj_str or "/Subtype/Image" in obj_str:
                    if "/ColorSpace /DeviceGray" in obj_str and "/BitsPerComponent 8" in obj_str:
                        continue
                    hidden_image_xrefs.append(xref)
        except Exception:
            pass

    tamper_report["Total Drawn Images Scanned"] = total_images
    tamper_report["Hidden / Unrendered Image XObjects"] = len(hidden_image_xrefs)
    tamper_report["Image-on-Image Stacked Overlays"] = len(image_overlays)
    tamper_report["Co-Boxed Small Patch / Strip Images"] = len(cobox_patches)
    tamper_report["Annotation / Stamp Overlays on Screenshots"] = len(annot_overlays)
    tamper_report["Cover-Up Box + Text Overlays on Screenshots"] = len(coverup_rects)
    tamper_report["Screenshot OCR Engine"] = (
        f"Active ({OCR_BACKEND}, scanned {ocr_scans_done} image(s))"
        if OCR_BACKEND
        else "Inactive — run 'pip install rapidocr-onnxruntime' to scan names & AWS IDs inside screenshots"
    )

    if image_overlays:
        pages_affected = sorted({ev["page"] for ev in image_overlays})
        most_common_hash, max_repeats = patch_hash_counts.most_common(1)[0]
        tamper_report["Pages With Stacked Images"] = ", ".join(str(p) for p in pages_affected)
        tamper_report["Most Repeated Overlay Patch"] = f"Hash {most_common_hash} (reused {max_repeats}x)"
        add_signal(
            signals,
            "Visual Tampering",
            "Stacked Image Overlays in PDF",
            65 if (len(image_overlays) >= 2 or max_repeats >= 2) else 40,
            f"{len(image_overlays)} stacked image overlay(s) across page(s) {pages_affected} (identical patch reused {max_repeats}x).",
            warnings,
        )

    if cobox_patches:
        cpages = sorted({c["page"] for c in cobox_patches})
        tamper_report["Pages With Small Strip / Patch Images"] = ", ".join(str(p) for p in cpages)
        add_signal(
            signals,
            "Visual Tampering",
            "Small Patch / Strip Inserted Alongside Screenshots",
            45 if len(cobox_patches) >= 2 else 30,
            f"{len(cobox_patches)} small banner/patch image(s) detected inside the same template frame or screenshot page(s) {cpages}.",
            warnings,
        )

    if hidden_image_xrefs:
        add_signal(
            signals,
            "Visual Tampering",
            "Hidden / Unrendered Embedded Images in PDF",
            35,
            f"{len(hidden_image_xrefs)} image XObject(s) are embedded in the PDF binary but not visibly rendered on any page (clipped or covered).",
            warnings,
        )

    if annot_overlays:
        apages = sorted({a["page"] for a in annot_overlays})
        tamper_report["Pages With Annotation Overlays"] = ", ".join(str(p) for p in apages)
        add_signal(
            signals,
            "Visual Tampering",
            "PDF Annotation / Stamp Overlay",
            50 if len(annot_overlays) >= 2 else 30,
            f"{len(annot_overlays)} PDF annotation/stamp overlay(s) placed directly over screenshots on pages {apages}.",
            warnings,
        )

    if coverup_rects:
        cpages = sorted({c["page"] for c in coverup_rects})
        tamper_report["Pages With Cover-Up Boxes"] = ", ".join(str(p) for p in cpages)
        add_signal(
            signals,
            "Visual Tampering",
            "Cover-Up Rectangle + Text Overlay",
            55 if len(coverup_rects) >= 2 else 35,
            f"{len(coverup_rects)} solid box + text cover-up(s) drawn on top of screenshots on pages {cpages}.",
            warnings,
        )

    evaluate_screenshot_identity_conflicts(
        screenshot_names_found, aws_ids_found, authorship, tamper_report, signals, warnings
    )

    sections["Visual Tampering & Overlay Forensics"] = tamper_report
    if page_map:
        sections["PDF Page-by-Page Image & Layer Map"] = page_map


def analyze_authorship(
    authorship: Dict[str, Any],
    sections: Dict[str, Dict[str, Any]],
    signals: List[Dict[str, Any]],
    warnings: List[str],
) -> None:
    author = (authorship.get("author") or "").strip()
    last_editor = (authorship.get("last_modified_by") or "").strip()
    xmp_creator = (authorship.get("xmp_creator") or "").strip()
    contributors: Set[str] = set(authorship.get("contributors", set()))
    path_users: Set[str] = set(authorship.get("path_usernames", set()))
    total_time_min = authorship.get("total_editing_time_min")
    word_count = authorship.get("word_count")
    revision = authorship.get("revision")

    report: Dict[str, Any] = {
        "Original Author": author or "Not recorded",
        "Last Modified By": last_editor or "Not recorded",
    }
    if xmp_creator:
        report["XMP Creator"] = xmp_creator
    if contributors:
        report["Other Embedded Contributors"] = ", ".join(sorted(contributors))
    if path_users:
        report["Leaked Local Path Usernames"] = ", ".join(sorted(path_users))
    if revision is not None:
        report["Revision Count"] = str(revision)

    if not is_generic_name(author) and not is_generic_name(last_editor):
        if not names_match(author, last_editor):
            report["Author vs. Last Editor Match"] = f"Different ('{author}' -> '{last_editor}')"
            add_signal(
                signals,
                "Authorship / Template",
                "Author vs Last Editor Mismatch",
                20,
                f"Original Author is '{author}', last edited by '{last_editor}'. "
                f"By itself this only indicates a shared template/format; check visual & content signals before concluding it was copied.",
                warnings=None,
            )
        else:
            report["Author vs. Last Editor Match"] = "Consistent (same person)"
    elif not is_generic_name(author):
        report["Author vs. Last Editor Match"] = "Only Original Author recorded (Word drops LastModifiedBy when exporting to PDF)"
    elif not is_generic_name(last_editor):
        report["Author vs. Last Editor Match"] = "Only Last Modified By recorded"
    else:
        report["Author vs. Last Editor Match"] = "Both fields missing or generic"

    if not is_generic_name(author) and not is_generic_name(xmp_creator):
        if not names_match(author, xmp_creator):
            add_signal(
                signals,
                "Content Conflict",
                "PDF Info vs XMP Author Conflict",
                35,
                f"Info.Author is '{author}' while XMP dc:creator is '{xmp_creator}'.",
                warnings,
            )

    reference_names = [n for n in (author, last_editor) if not is_generic_name(n)]
    unmatched_contributors = [
        c
        for c in sorted(contributors)
        if not is_generic_name(c) and reference_names and not any(names_match(c, ref) for ref in reference_names)
    ]
    if unmatched_contributors:
        add_signal(
            signals,
            "Authorship / Template",
            "Third-Party Contributor Traces",
            15,
            f"Comments, tracked changes, or annotations contain other names: {', '.join(unmatched_contributors)}.",
            warnings,
        )

    unmatched_path_users = [
        p
        for p in sorted(path_users)
        if reference_names and not any(names_match(p, ref) for ref in reference_names)
    ]
    if unmatched_path_users:
        add_signal(
            signals,
            "Authorship / Template",
            "Foreign Machine Path Username",
            15,
            f"Embedded local file path leaks username(s): {', '.join(unmatched_path_users)}.",
            warnings,
        )

    if (
        isinstance(total_time_min, int)
        and isinstance(word_count, int)
        and word_count >= 500
        and total_time_min <= 2
    ):
        add_signal(
            signals,
            "Post-Export Editing",
            "Bulk Copy / Low Editing Time",
            25,
            f"Document contains {word_count:,} words but recorded editing time is only {total_time_min} minute(s).",
            warnings,
        )

    sections["Authorship & Ownership Analysis"] = report


def inspect_ooxml(
    data: bytes,
    sections: Dict[str, Dict[str, Any]],
    indicators: List[str],
    signals: List[Dict[str, Any]],
    warnings: List[str],
    raw_artifacts: Dict[str, str],
    authorship: Dict[str, Any],
) -> None:
    try:
        zf = zipfile.ZipFile(io.BytesIO(data), "r")
    except zipfile.BadZipFile:
        warnings.append("File has PK signature but is not a valid ZIP/OOXML archive.")
        return

    with zf:
        names = zf.namelist()
        is_ooxml = any(
            n in names
            for n in ["[Content_Types].xml", "word/document.xml", "xl/workbook.xml", "ppt/presentation.xml"]
        )

        office_props: Dict[str, Any] = {}
        for xml_path in ["docProps/core.xml", "docProps/app.xml", "docProps/custom.xml"]:
            if xml_path not in names:
                continue
            raw_xml = zf.read(xml_path).decode("utf-8", errors="replace")
            raw_artifacts[xml_path] = raw_xml
            authorship["path_usernames"].update(extract_path_usernames(raw_xml))
            prefix = os.path.basename(xml_path).replace(".xml", "")
            try:
                root = _safe_xml_fromstring(raw_xml)
                for elem in root:
                    tag = _local_tag(elem)
                    text = (elem.text or "").strip()
                    if text:
                        office_props[f"{prefix}.{tag}"] = text
                    elif tag == "property" and "name" in elem.attrib:
                        prop_val = "".join(elem.itertext()).strip()
                        office_props[f"custom.{elem.attrib['name']}"] = prop_val
            except ET.ParseError:
                warnings.append(f"Could not parse XML cleanly: {xml_path}")

        if office_props:
            sections["Office Document Metadata (OOXML)"] = office_props

        if office_props.get("core.creator"):
            authorship["author"] = office_props["core.creator"]
        if office_props.get("core.lastModifiedBy"):
            authorship["last_modified_by"] = office_props["core.lastModifiedBy"]
        if office_props.get("core.revision"):
            authorship["revision"] = office_props["core.revision"]
        if office_props.get("app.TotalTime") and office_props["app.TotalTime"].isdigit():
            authorship["total_editing_time_min"] = int(office_props["app.TotalTime"])

        app_pages: Optional[int] = None
        if office_props.get("app.Pages") and office_props["app.Pages"].isdigit():
            app_pages = int(office_props["app.Pages"])

        if is_ooxml:
            if "docProps/app.xml" not in names:
                indicators.append(
                    "Missing docProps/app.xml (strong indicator of programmatic generation such as Node.js 'docx')."
                )
            creator = str(office_props.get("core.creator", ""))
            last_mod = str(office_props.get("core.lastModifiedBy", ""))
            if creator == "Un-named" or last_mod == "Un-named":
                indicators.append(
                    "Author/LastModifiedBy is 'Un-named' (default placeholder used by the Node.js 'docx' library)."
                )
            created_dt = parse_iso_timestamp(office_props.get("core.created", ""))
            modified_dt = parse_iso_timestamp(office_props.get("core.modified", ""))
            if created_dt and modified_dt:
                delta_ms = abs((modified_dt - created_dt).total_seconds() * 1000)
                office_props["forensics.createdToModifiedDeltaMs"] = f"{delta_ms:.1f} ms"
                if delta_ms < 1000 and str(office_props.get("core.revision", "")) in ("1", ""):
                    indicators.append(
                        f"Created and modified timestamps are only {delta_ms:.1f} ms apart at revision 1 (automated script generation)."
                    )

        if "word/document.xml" in names:
            doc_xml = zf.read("word/document.xml").decode("utf-8", errors="replace")
            word_forensics: Dict[str, Any] = {}
            rel_map: Dict[str, str] = {}
            if "word/_rels/document.xml.rels" in names:
                rels_xml = zf.read("word/_rels/document.xml.rels").decode("utf-8", errors="replace")
                raw_artifacts["word/_rels/document.xml.rels"] = rels_xml
                authorship["path_usernames"].update(extract_path_usernames(rels_xml))
                try:
                    r_root = _safe_xml_fromstring(rels_xml)
                    for rel in r_root:
                        rid = rel.attrib.get("Id", "")
                        target = rel.attrib.get("Target", "")
                        if rid and target:
                            rel_map[rid] = target
                except ET.ParseError:
                    pass
                ext_urls = sorted(set(re.findall(r'Target="(https?://[^"]+)"', rels_xml)))
                if ext_urls:
                    word_forensics["External Hyperlinks"] = f"{len(ext_urls)} found"
                    word_forensics["Links List"] = ", ".join(ext_urls[:15])

            try:
                root = _safe_xml_fromstring(doc_xml)
                texts = [el.text for el in _iter_skip_tags(root, {"Fallback"}) if _local_tag(el) == "t" and el.text]
                full_text = " ".join(texts)
                live_words = len(full_text.split())
                authorship["word_count"] = live_words
                word_forensics["Live Word Count"] = live_words
                word_forensics["Live Character Count"] = len(full_text)
                word_forensics["Paragraphs"] = sum(1 for el in _iter_skip_tags(root, {"Fallback"}) if _local_tag(el) == "p")
                word_forensics["Tables"] = sum(1 for el in _iter_skip_tags(root, {"Fallback"}) if _local_tag(el) == "tbl")

                doc_aws_ids = extract_aws_account_ids(full_text)

                ins_nodes = [el for el in _iter_skip_tags(root, {"Fallback"}) if _local_tag(el) == "ins"]
                del_nodes = [el for el in _iter_skip_tags(root, {"Fallback"}) if _local_tag(el) == "del"]
                word_forensics["Tracked Insertions (w:ins)"] = len(ins_nodes)
                word_forensics["Tracked Deletions (w:del)"] = len(del_nodes)
                change_authors = {
                    v.strip()
                    for node in ins_nodes + del_nodes
                    for k, v in node.attrib.items()
                    if k.endswith("}author") or k == "author"
                }
                if change_authors:
                    word_forensics["Tracked Change Authors"] = ", ".join(sorted(change_authors))
                    authorship["contributors"].update(change_authors)

                _scan_docx_visual_layers(
                    root, rel_map, zf, names, app_pages, authorship, doc_aws_ids, sections, signals, warnings
                )
            except ET.ParseError:
                warnings.append("Failed to parse word/document.xml.")

            rsids = sorted(set(re.findall(r'rsid[A-Za-z]*="([0-9A-Fa-f]{8})"', doc_xml)))
            word_forensics["Unique Editing Session RSIDs"] = len(rsids)
            if rsids:
                word_forensics["Sample RSIDs"] = ", ".join(rsids[:12])

            if "word/comments.xml" in names:
                c_xml = zf.read("word/comments.xml").decode("utf-8", errors="replace")
                raw_artifacts["word/comments.xml"] = c_xml
                try:
                    c_root = _safe_xml_fromstring(c_xml)
                    comments = [el for el in c_root.iter() if _local_tag(el) == "comment"]
                    comment_authors = sorted(
                        {
                            v.strip()
                            for el in comments
                            for k, v in el.attrib.items()
                            if k.endswith("}author") or k == "author"
                        }
                    )
                    word_forensics["Comments Count"] = len(comments)
                    if comment_authors:
                        word_forensics["Comment Authors"] = ", ".join(comment_authors)
                        authorship["contributors"].update(comment_authors)
                except ET.ParseError:
                    pass

            if "word/fontTable.xml" in names:
                f_xml = zf.read("word/fontTable.xml").decode("utf-8", errors="replace")
                fonts = sorted(set(re.findall(r'w:name="([^"]+)"', f_xml)))
                if fonts:
                    word_forensics["Declared Fonts"] = ", ".join(fonts[:20])

            media_files = [n for n in names if n.startswith("word/media/")]
            word_forensics["Embedded Media Files"] = (
                f"{len(media_files)} files ({', '.join(media_files[:10])})" if media_files else "None"
            )
            sections["Word Deep Forensics"] = word_forensics

        manifest: Dict[str, Any] = {"Total Archive Entries": len(names)}
        for info in zf.infolist()[:35]:
            dt = f"{info.date_time[0]:04d}-{info.date_time[1]:02d}-{info.date_time[2]:02d} {info.date_time[3]:02d}:{info.date_time[4]:02d}:{info.date_time[5]:02d}"
            manifest[info.filename] = f"{info.file_size:,} B (compressed {info.compress_size:,} B) | {dt}"
        if len(names) > 35:
            manifest["..."] = f"{len(names) - 35} additional archive entries omitted"
        sections["ZIP / Package Manifest"] = manifest


def inspect_pdf(
    data: bytes,
    sections: Dict[str, Dict[str, Any]],
    indicators: List[str],
    signals: List[Dict[str, Any]],
    warnings: List[str],
    raw_artifacts: Dict[str, str],
    authorship: Dict[str, Any],
) -> None:
    pdf_info: Dict[str, Any] = {}
    xmp_info: Dict[str, Any] = {}
    forensics: Dict[str, Any] = {}

    creator_val = ""
    producer_val = ""
    cdate_val = ""
    mdate_val = ""

    if HAS_PYPDF:
        try:
            reader = PdfReader(io.BytesIO(data))
            pdf_info["PDF Header Version"] = reader.pdf_header
            pdf_info["Page Count"] = len(reader.pages)
            pdf_info["Is Encrypted"] = str(reader.is_encrypted)

            if len(reader.pages) > 0:
                box = reader.pages[0].mediabox
                pdf_info["Page 1 Dimensions (pt)"] = f"{float(box.width):.1f} x {float(box.height):.1f}"

            if reader.metadata:
                for k, v in reader.metadata.items():
                    clean_k = str(k).lstrip("/")
                    val_str = str(v).strip()
                    pdf_info[f"Info.{clean_k}"] = val_str
                    low_k = clean_k.lower()
                    if low_k == "author" and val_str:
                        authorship["author"] = val_str
                    elif low_k in ("lastmodifiedby", "modifier") and val_str:
                        authorship["last_modified_by"] = val_str
                    elif low_k == "creator":
                        creator_val = val_str
                    elif low_k == "producer":
                        producer_val = val_str
                    elif low_k == "creationdate":
                        cdate_val = val_str
                    elif low_k == "moddate":
                        mdate_val = val_str

            try:
                xmp = reader.xmp_metadata
                if xmp:
                    xmp_map = {
                        "xmp.creator_tool": xmp.xmp_creator_tool,
                        "xmp.create_date": xmp.xmp_create_date,
                        "xmp.modify_date": xmp.xmp_modify_date,
                        "xmp.metadata_date": xmp.xmp_metadata_date,
                        "xmp.pdf_producer": xmp.pdf_producer,
                        "xmp.pdf_keywords": xmp.pdf_keywords,
                        "xmp.dc_title": xmp.dc_title,
                        "xmp.dc_creator": xmp.dc_creator,
                        "xmp.dc_description": xmp.dc_description,
                        "xmp.document_id": xmp.xmpmm_document_id,
                        "xmp.instance_id": xmp.xmpmm_instance_id,
                    }
                    for k, v in xmp_map.items():
                        if v is not None and str(v).strip():
                            if isinstance(v, list):
                                joined = ", ".join(str(x).strip() for x in v if str(x).strip())
                                xmp_info[k] = joined
                                if k == "xmp.dc_creator" and joined:
                                    authorship["xmp_creator"] = joined
                            else:
                                xmp_info[k] = str(v)
                                if k == "xmp.dc_creator":
                                    authorship["xmp_creator"] = str(v).strip()
                    if getattr(xmp, "rdf_root", None) is not None:
                        raw_xmp = xmp.rdf_root.toxml()
                        raw_artifacts["PDF XMP (pypdf)"] = raw_xmp
                        authorship["path_usernames"].update(extract_path_usernames(raw_xmp))
            except Exception as exc:
                warnings.append(f"XMP parser notice: {exc}")
        except Exception as exc:
            warnings.append(f"pypdf read warning: {exc}")

    prod_low = producer_val.lower()
    crea_low = creator_val.lower()
    matched_editors = [ed for ed in PDF_EDITOR_SIGNATURES if ed in prod_low and ed not in crea_low]
    if matched_editors:
        add_signal(
            signals,
            "Post-Export Editing",
            "PDF Edited in External Tool",
            30,
            f"Originally created with '{creator_val or 'Unknown'}', later re-saved/edited using '{producer_val}'.",
            warnings,
        )

    dt_c = parse_pdf_date(cdate_val)
    dt_m = parse_pdf_date(mdate_val)
    mod_gap_min = 0.0
    if dt_c and dt_m:
        mod_gap_min = abs((dt_m - dt_c).total_seconds()) / 60.0
        forensics["Creation to Modification Gap"] = f"{mod_gap_min:.1f} minutes"

    latin = data.decode("latin-1", errors="replace")
    authorship["path_usernames"].update(extract_path_usernames(latin))

    eof_count = len(re.findall(r"%%EOF", latin))
    prev_count = len(re.findall(r"/Prev\s+\d+", latin))
    forensics["EOF Markers (%%EOF)"] = eof_count
    forensics["Incremental Updates (/Prev)"] = prev_count
    if eof_count > 1 or prev_count > 0:
        forensics["Revision Note"] = (
            "Multiple %%EOF markers or /Prev offsets detected — file was incrementally updated after initial export."
        )

    annot_authors = sorted(
        {
            m.strip()
            for m in re.findall(
                r"/Subtype\s*/(?:Text|Highlight|FreeText|Underline|Squiggly|StrikeOut|Popup)[^<>]{0,250}/T\s*\(([^()]{2,80})\)",
                latin,
            )
            if not is_generic_name(m)
        }
    )
    if annot_authors:
        forensics["PDF Annotation Authors (/T)"] = ", ".join(annot_authors[:15])
        authorship["contributors"].update(annot_authors)

    id_matches = re.findall(r"/ID\s*\[\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\]", latin)
    id_mismatch = False
    if id_matches:
        id1, id2 = id_matches[-1]
        forensics["Document ID [Original]"] = id1
        forensics["Document ID [Modified]"] = id2
        if id1 == id2:
            forensics["ID Pair Match"] = "Identical (unmodified since creation)"
        else:
            forensics["ID Pair Match"] = "Different (modified after creation)"
            id_mismatch = True

    if id_mismatch or (mod_gap_min >= 10 and (eof_count > 1 or prev_count > 0)):
        add_signal(
            signals,
            "Post-Export Editing",
            "Post-Creation PDF Modification",
            20,
            f"PDF was modified after initial export (ID mismatch={id_mismatch}, ModDate gap={mod_gap_min:.1f} min, %%EOF={eof_count}).",
            warnings,
        )

    fonts = sorted(set(re.findall(r"/BaseFont\s*/([^\s/\[\]<>()]+)", latin)))
    if fonts:
        forensics["Embedded / Referenced Fonts"] = ", ".join(fonts[:25])

    uris = sorted(set(re.findall(r"/URI\s*\(([^)]+)\)", latin)))
    if uris:
        forensics["External URIs"] = ", ".join(uris[:20])

    triggers = [
        tok
        for tok in ["/JavaScript", "/JS", "/OpenAction", "/AA", "/Launch", "/EmbeddedFile", "/RichMedia"]
        if re.search(rf"{tok}\b", latin)
    ]
    forensics["Active / Security Triggers"] = ", ".join(triggers) if triggers else "None detected"
    if any(t in triggers for t in ["/JavaScript", "/JS", "/Launch"]):
        warnings.append(f"PDF contains active script/launch triggers: {', '.join(triggers)}")

    if "PDF XMP (pypdf)" not in raw_artifacts:
        xmp_match = re.search(r"(<x:xmpmeta[\s\S]*?</x:xmpmeta>)", latin)
        if xmp_match:
            raw_artifacts["PDF XMP (Raw Carved)"] = xmp_match.group(1)

    if pdf_info:
        sections["PDF Document Info"] = pdf_info
    if xmp_info:
        sections["PDF XMP Metadata"] = xmp_info
    if forensics:
        sections["PDF Binary Forensics"] = forensics

    detect_pdf_visual_tampering(data, authorship, sections, signals, warnings)


def _dms_to_decimal(dms, ref: str) -> Optional[float]:
    try:
        deg, mins, secs = [float(x) for x in dms]
        val = deg + (mins / 60.0) + (secs / 3600.0)
        if ref in ("S", "W"):
            val = -val
        return round(val, 6)
    except Exception:
        return None


def inspect_png_chunks(data: bytes) -> Dict[str, Any]:
    chunks: Dict[str, Any] = {}
    pos = 8
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8].decode("ascii", errors="replace")
        cdata = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == "tEXt" and b"\x00" in cdata:
            k, v = cdata.split(b"\x00", 1)
            chunks[f"PNG.tEXt.{k.decode('latin-1', errors='replace')}"] = v.decode("latin-1", errors="replace")
        elif ctype == "zTXt" and b"\x00" in cdata:
            k, rest = cdata.split(b"\x00", 1)
            if len(rest) > 1:
                try:
                    val = zlib.decompress(rest[1:]).decode("latin-1", errors="replace")
                    chunks[f"PNG.zTXt.{k.decode('latin-1', errors='replace')}"] = val
                except Exception:
                    pass
        elif ctype == "iTXt" and b"\x00" in cdata:
            parts = cdata.split(b"\x00", 5)
            if len(parts) >= 5:
                k = parts[0].decode("utf-8", errors="replace")
                val = parts[-1].decode("utf-8", errors="replace")
                chunks[f"PNG.iTXt.{k}"] = val[:500]
        elif ctype == "IEND":
            break
    return chunks


def inspect_image(
    data: bytes,
    sections: Dict[str, Dict[str, Any]],
    warnings: List[str],
    authorship: Dict[str, Any],
) -> None:
    img_meta: Dict[str, Any] = {}
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        img_meta.update(inspect_png_chunks(data))

    if HAS_PILLOW:
        try:
            with Image.open(io.BytesIO(data)) as img:
                img_meta["Format"] = img.format
                img_meta["Dimensions"] = f"{img.width} x {img.height} px"
                img_meta["Color Mode"] = img.mode
                if img.height:
                    img_meta["Aspect Ratio"] = f"{img.width / img.height:.3f}"

                exif = img.getexif()
                if exif:
                    exif_dict: Dict[str, Any] = {}
                    for tag_id, val in exif.items():
                        tag_name = ExifTags.TAGS.get(tag_id, str(tag_id))
                        exif_dict[tag_name] = str(val)[:300]
                        if tag_name in ("Artist", "XPAuthor") and str(val).strip():
                            authorship["author"] = str(val).strip()
                    try:
                        gps_ifd = exif.get_ifd(0x8825)
                        if gps_ifd:
                            gps_named = {ExifTags.GPSTAGS.get(k, str(k)): v for k, v in gps_ifd.items()}
                            lat = _dms_to_decimal(gps_named.get("GPSLatitude"), gps_named.get("GPSLatitudeRef", "N"))
                            lon = _dms_to_decimal(gps_named.get("GPSLongitude"), gps_named.get("GPSLongitudeRef", "E"))
                            if lat is not None and lon is not None:
                                exif_dict["GPS Coordinates (Decimal)"] = f"{lat}, {lon}"
                    except Exception:
                        pass
                    if exif_dict:
                        sections["Image EXIF & Camera Metadata"] = exif_dict
        except Exception as exc:
            warnings.append(f"Image inspection notice: {exc}")
    elif not img_meta:
        warnings.append("Pillow is not installed; install 'pillow' for full EXIF/GPS image inspection.")

    if img_meta:
        sections["Image Properties & Chunks"] = img_meta


def inspect_text_file(data: bytes, sections: Dict[str, Dict[str, Any]]) -> None:
    try:
        text = data.decode("utf-8")
        encoding = "UTF-8"
    except UnicodeDecodeError:
        return
    if "\x00" in text[:1024]:
        return

    lines = text.splitlines()
    crlf = text.count("\r\n")
    lf = text.count("\n") - crlf
    sections["Text / Code Statistics"] = {
        "Detected Encoding": encoding,
        "Line Count": len(lines),
        "Word Count": len(text.split()),
        "Character Count": len(text),
        "Line Endings": "CRLF (Windows)" if crlf > lf else ("LF (Unix/macOS)" if lf > 0 else "Single Line"),
    }


def scan_ai_signatures(sections: Dict[str, Dict[str, Any]], indicators: List[str]) -> None:
    seen = set(indicators)
    skip_sections = {
        "Universal File Info",
        "ZIP / Package Manifest",
        "Authorship & Ownership Analysis",
        "Visual Tampering & Overlay Forensics",
        "PDF Page-by-Page Image & Layer Map",
        "DOCX Page-by-Page Image & Layer Map",
        "Embedded Media Forensics (word/media)",
        "Forensic Risk Verdict Breakdown",
    }
    for sec_name, kv in sections.items():
        if sec_name in skip_sections:
            continue
        for k, v in kv.items():
            val_str = str(v)
            val_lower = val_str.lower()
            for sig in AI_TOOL_SIGNATURES:
                if sig in val_lower:
                    msg = f"[{sec_name}] {k} matches '{sig}' -> {val_str[:120]}"
                    if msg not in seen:
                        indicators.append(msg)
                        seen.add(msg)


def _validate_zip_bomb(data: bytes) -> None:
    """Reject ZIP bombs regardless of filename extension (closes .odt / renamed archive bypass)."""
    if not (data.startswith(b"PK\x03\x04") or zipfile.is_zipfile(io.BytesIO(data))):
        return
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            infos = zf.infolist()
            if len(infos) > 500:
                raise ValueError("ZIP archive exceeds 500 entries limit")
            if sum(i.file_size for i in infos) > 100 * 1024 * 1024:
                raise ValueError("ZIP uncompressed size exceeds 100 MB limit")
    except zipfile.BadZipFile:
        return


def inspect_file_data(data: bytes, filename: str) -> Dict[str, Any]:
    max_bytes = 25 * 1024 * 1024
    if len(data) == 0:
        raise ValueError("Uploaded file is empty")
    if len(data) > max_bytes:
        raise ValueError("File exceeds 25 MB size limit")

    _validate_zip_bomb(data)
    ext = Path(filename).suffix.lower()
    mime_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"

    sections: Dict[str, Dict[str, Any]] = {}
    indicators: List[str] = []
    signals: List[Dict[str, Any]] = []
    warnings: List[str] = []
    raw_artifacts: Dict[str, str] = {}
    authorship: Dict[str, Any] = {
        "author": "",
        "last_modified_by": "",
        "xmp_creator": "",
        "contributors": set(),
        "path_usernames": set(),
        "total_editing_time_min": None,
        "word_count": None,
        "revision": None,
    }

    magic_bytes = data[:16]
    entropy = shannon_entropy(data)

    sections["Universal File Info"] = {
        "File Name": filename,
        "File Size": format_bytes(len(data)),
        "MIME Type": mime_type,
        "MD5 Hash": hashlib.md5(data).hexdigest(),
        "SHA-1 Hash": hashlib.sha1(data).hexdigest(),
        "SHA-256 Hash": hashlib.sha256(data).hexdigest(),
        "Shannon Entropy": f"{entropy} / 8.0",
        "Magic Bytes (Hex)": " ".join(f"{b:02X}" for b in magic_bytes),
        "Magic Bytes (ASCII)": "".join(chr(b) if 32 <= b <= 126 else "." for b in magic_bytes),
        "Detected Signature": detect_magic(data),
    }

    raw_artifacts["Hex Dump (First 512 Bytes)"] = make_hex_dump(data, 512)

    is_document_or_image = False
    try:
        if data.startswith(b"PK\x03\x04") or ext in (".docx", ".xlsx", ".pptx", ".zip", ".odt"):
            is_document_or_image = True
            inspect_ooxml(data, sections, indicators, signals, warnings, raw_artifacts, authorship)
        elif data.startswith(b"%PDF-") or ext == ".pdf":
            is_document_or_image = True
            inspect_pdf(data, sections, indicators, signals, warnings, raw_artifacts, authorship)
        elif (
            data.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF87a", b"GIF89a"))
            or ext in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tiff")
        ):
            is_document_or_image = True
            inspect_image(data, sections, warnings, authorship)
        else:
            inspect_text_file(data, sections)
    except ValueError:
        raise
    except Exception as parse_exc:
        warnings.append(f"Format parser handled malformed content safely: {type(parse_exc).__name__}")

    if is_document_or_image:
        analyze_authorship(authorship, sections, signals, warnings)

    scan_ai_signatures(sections, indicators)
    verdict, badge_level, risk_score = compute_forensic_verdict(signals, indicators, sections)

    ordered_sections: Dict[str, Dict[str, Any]] = {}
    for priority_key in (
        "Forensic Risk Verdict Breakdown",
        "Visual Tampering & Overlay Forensics",
        "PDF Page-by-Page Image & Layer Map",
        "DOCX Page-by-Page Image & Layer Map",
        "Embedded Media Forensics (word/media)",
        "Authorship & Ownership Analysis",
        "Universal File Info",
    ):
        if priority_key in sections:
            ordered_sections[priority_key] = sections[priority_key]
    for k, v in sections.items():
        if k not in ordered_sections:
            ordered_sections[k] = v

    # Explicit Edited Prediction for Word & PDF Documents
    edit_indicators: List[str] = []
    author = str(authorship.get("author") or "").strip()
    last_mod = str(authorship.get("last_modified_by") or "").strip()
    rev_raw = str(authorship.get("revision") or "")
    rev_count = int(rev_raw) if rev_raw.isdigit() else 1
    total_time = authorship.get("total_editing_time_min")

    word_forensics_sec = sections.get("Word Deep Forensics", {})
    rsid_raw = word_forensics_sec.get("Unique Editing Session RSIDs", 0)
    rsid_count = int(rsid_raw) if isinstance(rsid_raw, int) or str(rsid_raw).isdigit() else 0

    author_mismatch = bool(author and last_mod and not names_match(author, last_mod))
    if author_mismatch:
        edit_indicators.append(f"Author mismatch: Created by '{author}', modified by '{last_mod}'")

    if rev_count > 1:
        edit_indicators.append(f"Multiple revisions recorded ({rev_count} revisions)")

    if total_time is not None and total_time > 0:
        edit_indicators.append(f"Recorded editing time: {total_time} minute(s)")

    if rsid_count > 1:
        edit_indicators.append(f"Multiple distinct editing sessions detected ({rsid_count} sessions)")

    # PDF incremental updates or ID pair mismatch (matches actual section name 'PDF Binary Forensics')
    pdf_forensics = sections.get("PDF Binary Forensics", {})
    if int(pdf_forensics.get("Incremental Updates (/Prev)", 0) or 0) > 0:
        edit_indicators.append("PDF was incrementally modified after initial export")
    if pdf_forensics.get("ID Pair Match") == "Different (modified after creation)":
        edit_indicators.append("PDF Document ID pair indicates modification after creation")

    # Signals for post-export editing
    for sig in signals:
        cat = str(sig.get("category", "")).lower()
        if "editing" in cat or "tampering" in cat or "conflict" in cat:
            sig_detail = sig.get("details") or sig.get("detail") or ""
            edit_indicators.append(f"{sig.get('signal')}: {sig_detail}")

    is_edited = len(edit_indicators) > 0
    confidence = min(99, 70 + len(edit_indicators) * 8) if is_edited else 92

    edit_prediction = {
        "isEdited": is_edited,
        "prediction": "EDITED" if is_edited else "ORIGINAL",
        "confidence": confidence,
        "summary": (
            f"Document has been edited ({len(edit_indicators)} modification indicators detected)."
            if is_edited
            else "Document appears original with no multi-session editing or tampering indicators."
        ),
        "author": author or "Unknown",
        "lastModifiedBy": last_mod or author or "Unknown",
        "authorMismatch": author_mismatch,
        "revisionCount": rev_count,
        "totalEditingTimeMinutes": total_time,
        "editIndicators": edit_indicators,
    }

    return {
        "fileName": filename,
        "fileSizeBytes": len(data),
        "fileSizeHuman": format_bytes(len(data)),
        "sha256": sections.get("Universal File Info", {}).get("SHA-256 Hash", ""),
        "entropy": entropy,
        "riskScore": risk_score,
        "badgeLevel": badge_level,
        "verdict": verdict,
        "editPrediction": edit_prediction,
        "inspectedAt": datetime.now(timezone.utc).isoformat(),
        "signals": signals,
        "automatedAiIndicators": indicators,
        "warnings": warnings,
        "metadata": ordered_sections,
        "rawArtifacts": raw_artifacts,
    }


if HAS_FASTAPI:
    @app.get("/health")
    async def health_check():
        return {"status": "ok", "service": "teacher-scan", "ocr": OCR_BACKEND or "inactive"}

    @app.get("/")
    async def serve_frontend():
        if _is_production() and os.environ.get("ENABLE_FORENSICS_UI", "").strip().lower() != "true":
            raise HTTPException(status_code=404, detail="Not found")
        if not INDEX_HTML.exists():
            raise HTTPException(status_code=404, detail="index.html not found next to app.py")
        return FileResponse(INDEX_HTML)

    @app.post("/api/inspect")
    async def inspect_uploaded_file(
        file: UploadFile = File(...),
        x_teacher_scan_token: Optional[str] = Header(default=None, alias="X-Teacher-Scan-Token"),
    ):
        expected_token = os.environ.get("TEACHER_SCAN_INTERNAL_TOKEN", "").strip()
        if not expected_token:
            raise HTTPException(
                status_code=503,
                detail="Teacher Scan internal token is not configured",
            )
        provided_token = (x_teacher_scan_token or "").strip()
        if not provided_token or not hmac.compare_digest(provided_token, expected_token):
            raise HTTPException(status_code=401, detail="Unauthorized Teacher Scan request")

        max_bytes = 25 * 1024 * 1024
        data = await file.read(max_bytes + 1)
        if len(data) == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty")
        if len(data) > max_bytes:
            raise HTTPException(status_code=413, detail="File exceeds 25 MB size limit")

        filename = file.filename or "unnamed_file"
        try:
            result = await asyncio.to_thread(inspect_file_data, data, filename)
        except ValueError as exc:
            detail = str(exc)
            status_code = 413 if ("100 MB" in detail or "25 MB" in detail) else 400
            raise HTTPException(status_code=status_code, detail=detail)
        except Exception:
            raise HTTPException(
                status_code=422,
                detail="Unable to inspect uploaded file: malformed or unsupported document",
            )
        return JSONResponse(result)


if __name__ == "__main__":
    import sys
    import json

    # If run with a file path argument: execute direct CLI inspection
    if len(sys.argv) > 1 and not sys.argv[1].startswith("-"):
        file_path = Path(sys.argv[1])
        if not file_path.exists():
            print(json.dumps({"error": f"File not found: {sys.argv[1]}"}), file=sys.stderr)
            sys.exit(1)
        data_bytes = file_path.read_bytes()
        res = inspect_file_data(data_bytes, file_path.name)
        print(json.dumps(res))
        sys.exit(0)

    # Otherwise run Uvicorn server if available
    if HAS_FASTAPI:
        try:
            import uvicorn
            bind_host = os.environ.get("TEACHER_SCAN_HOST", "127.0.0.1").strip() or "127.0.0.1"
            uvicorn.run(app, host=bind_host, port=int(os.environ.get("TEACHER_SCAN_PORT", "8000")))
        except ImportError:
            print("Uvicorn not installed. Run: pip install uvicorn")
            sys.exit(1)
    else:
        venv_python = BASE_DIR / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        if (
            venv_python.exists()
            and Path(sys.executable).resolve() != venv_python.resolve()
            and not os.environ.get("TEACHER_SCAN_REEXEC")
        ):
            import subprocess
            proc = subprocess.run(
                [str(venv_python), str(Path(__file__).resolve()), *sys.argv[1:]],
                env={**os.environ, "TEACHER_SCAN_REEXEC": "1"},
            )
            sys.exit(proc.returncode)
        print("FastAPI is not installed. To run the HTTP server: pip install fastapi uvicorn")
        print("Usage for CLI file inspection: python app.py <path_to_file>")
        sys.exit(1)