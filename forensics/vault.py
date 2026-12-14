"""
Authenticated Encryption Vault for Handover Forensics (zero external dependencies).

Cipher construction (Python stdlib only):
- 256-bit master key (64 hex chars) loaded from FORENSICS_DECRYPTION_KEY or <repo>/forensics.key
- Per-file 128-bit random nonce
- Subkey derivation via HMAC-SHA256 (separate encryption key & MAC key)
- Keystream: SHA-256 CTR mode (SHA256(enc_key || nonce || counter_be64))
- Integrity & authenticity: Encrypt-then-MAC HMAC-SHA256 verified in constant time
  via hmac.compare_digest BEFORE decryption.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import struct
import sys
from pathlib import Path

MAGIC = b"HOVF1"
NONCE_LEN = 16
TAG_LEN = 32
HEADER_LEN = len(MAGIC) + NONCE_LEN

FORENSICS_DIR = Path(__file__).resolve().parent
REPO_ROOT = FORENSICS_DIR.parent
DEFAULT_KEY_PATH = REPO_ROOT / "forensics.key"


def _derive_subkeys(master_key: bytes) -> tuple[bytes, bytes]:
    enc_key = hmac.new(master_key, b"handover-forensics-enc-v1", hashlib.sha256).digest()
    mac_key = hmac.new(master_key, b"handover-forensics-mac-v1", hashlib.sha256).digest()
    return enc_key, mac_key


def _xor_keystream(enc_key: bytes, nonce: bytes, data: bytes) -> bytes:
    out = bytearray(len(data))
    block_count = (len(data) + 31) // 32
    offset = 0
    for counter in range(block_count):
        block = hashlib.sha256(enc_key + nonce + struct.pack(">Q", counter)).digest()
        chunk = data[offset : offset + 32]
        for i, b in enumerate(chunk):
            out[offset + i] = b ^ block[i]
        offset += len(chunk)
    return bytes(out)


def parse_key_hex(raw: str) -> bytes:
    cleaned = raw.strip()
    if len(cleaned) != 64:
        raise PermissionError(
            "Access denied: forensics decryption key must be a 64-character hex string (256-bit)."
        )
    try:
        return bytes.fromhex(cleaned)
    except ValueError as exc:
        raise PermissionError("Access denied: malformed forensics decryption key.") from exc


def load_master_key(key_path: Path | None = None) -> bytes:
    env_key = os.environ.get("FORENSICS_DECRYPTION_KEY", "").strip()
    if env_key:
        return parse_key_hex(env_key)

    target = key_path or DEFAULT_KEY_PATH
    if not target.exists():
        raise PermissionError(
            f"Access denied: missing forensics decryption key at {target}. "
            "Provide forensics.key in the main folder or set FORENSICS_DECRYPTION_KEY."
        )
    return parse_key_hex(target.read_text(encoding="utf-8"))


def encrypt_bytes(master_key: bytes, plaintext: bytes) -> bytes:
    enc_key, mac_key = _derive_subkeys(master_key)
    nonce = secrets.token_bytes(NONCE_LEN)
    ciphertext = _xor_keystream(enc_key, nonce, plaintext)
    body = MAGIC + nonce + ciphertext
    tag = hmac.new(mac_key, body, hashlib.sha256).digest()
    return body + tag


def decrypt_bytes(master_key: bytes, blob: bytes) -> bytes:
    if len(blob) < HEADER_LEN + TAG_LEN or not blob.startswith(MAGIC):
        raise PermissionError("Access denied: corrupted or unrecognized encrypted forensics file.")
    enc_key, mac_key = _derive_subkeys(master_key)
    body = blob[:-TAG_LEN]
    expected_tag = blob[-TAG_LEN:]
    actual_tag = hmac.new(mac_key, body, hashlib.sha256).digest()
    if not hmac.compare_digest(expected_tag, actual_tag):
        raise PermissionError("Access denied: invalid forensics decryption key or tampered ciphertext.")
    nonce = body[len(MAGIC) : HEADER_LEN]
    ciphertext = body[HEADER_LEN:]
    return _xor_keystream(enc_key, nonce, ciphertext)


def decrypt_forensics_asset(filename: str, key_path: Path | None = None) -> bytes:
    enc_path = FORENSICS_DIR / filename
    if not enc_path.exists():
        raise FileNotFoundError(f"Encrypted forensics asset not found: {enc_path}")
    master_key = load_master_key(key_path)
    return decrypt_bytes(master_key, enc_path.read_bytes())


def generate_key_file(key_path: Path = DEFAULT_KEY_PATH, overwrite: bool = False) -> Path:
    if key_path.exists() and not overwrite:
        return key_path
    raw_hex = secrets.token_hex(32)
    key_path.write_text(raw_hex + "\n", encoding="utf-8")
    try:
        os.chmod(key_path, 0o600)
    except OSError:
        pass
    return key_path


def _cli() -> int:
    args = sys.argv[1:]
    if not args:
        print(
            "Usage:\n"
            "  python forensics/vault.py encrypt <source_file> <dest_enc_file>\n"
            "  python forensics/vault.py decrypt <enc_file> <dest_plain_file>\n"
            "  python forensics/vault.py verify <enc_file>",
            file=sys.stderr,
        )
        return 1

    cmd = args[0]
    if cmd == "encrypt" and len(args) == 3:
        key = load_master_key()
        src = Path(args[1])
        dst = Path(args[2])
        dst.write_bytes(encrypt_bytes(key, src.read_bytes()))
        print(f"Encrypted {src.name} -> {dst.name}")
        return 0

    if cmd == "decrypt" and len(args) == 3:
        key = load_master_key()
        src = Path(args[1])
        dst = Path(args[2])
        dst.write_bytes(decrypt_bytes(key, src.read_bytes()))
        print(f"Decrypted {src.name} -> {dst.name}")
        return 0

    if cmd == "verify" and len(args) == 2:
        key = load_master_key()
        src = Path(args[1])
        plain = decrypt_bytes(key, src.read_bytes())
        print(f"Verified {src.name} ({len(plain)} bytes decrypted in memory)")
        return 0

    print("Invalid arguments.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(_cli())
