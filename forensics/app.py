"""
Handover Forensics Encrypted Loader Stub.

All document forensics scanning, metadata inspection, OCR, and edit-prediction source code
is stored encrypted in `forensics/app.py.enc` (authenticated SHA-256-CTR + HMAC-SHA256).
Execution requires the single 256-bit master key in `<repo>/forensics.key`
(or the `FORENSICS_DECRYPTION_KEY` environment variable).
"""

from __future__ import annotations

import sys
from pathlib import Path

_FORENSICS_DIR = Path(__file__).resolve().parent


def _boot_encrypted_forensics() -> None:
    if str(_FORENSICS_DIR) not in sys.path:
        sys.path.insert(0, str(_FORENSICS_DIR))
    from vault import decrypt_forensics_asset

    source_text = decrypt_forensics_asset("app.py.enc").decode("utf-8")
    code = compile(source_text, str(_FORENSICS_DIR / "app.py.enc"), "exec")
    exec(code, globals())  # noqa: S102


_boot_encrypted_forensics()
