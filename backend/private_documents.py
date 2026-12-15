"""Shared private-file validation, persistence, and access checks."""
from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

from fastapi import HTTPException

from .database import get_connection

PRIVATE_DIR = Path(__file__).resolve().parent.parent / "private_uploads"
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
SIGNATURES = {
    "image/jpeg": lambda data: data.startswith(b"\xff\xd8\xff"),
    "image/png": lambda data: data.startswith(b"\x89PNG\r\n\x1a\n"),
    "image/webp": lambda data: data.startswith(b"RIFF") and data[8:12] == b"WEBP",
    "application/pdf": lambda data: data.startswith(b"%PDF-"),
}
DOCUMENT_CATEGORIES = {
    "identity": "land",
    "land_ownership": "land",
    "tenancy_authorization": "land",
    "crop_photo": "inspection",
    "other": "seed_bill",
    "seed_bill": "seed_bill",
    "inspection": "inspection",
    "land": "land",
}


def store_private_document(
    *, content: bytes, filename: str | None, media_type: str | None,
    farmer_id: int, category: str, draft_id: int | None = None,
    application_id: int | None = None,
) -> dict:
    if category not in DOCUMENT_CATEGORIES:
        raise HTTPException(status_code=422, detail="Unsupported document category")
    if not content or len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Upload must be between 1 byte and 10 MB")
    signature = SIGNATURES.get(media_type or "")
    if signature is None or not signature(content):
        raise HTTPException(status_code=415, detail="Upload must be a valid JPEG, PNG, WebP, or PDF")
    if category == "crop_photo" and not (media_type or "").startswith("image/"):
        raise HTTPException(status_code=415, detail="Crop photographs must be uploaded as JPEG, PNG, or WebP images")

    supplied_name = Path(filename or "document").name
    safe_name = "".join(char for char in supplied_name if char.isprintable() and char not in "\\/")[:200]
    safe_name = safe_name or "document"
    stored_name = uuid.uuid4().hex
    PRIVATE_DIR.mkdir(parents=True, exist_ok=True)
    path = PRIVATE_DIR / stored_name
    path.write_bytes(content)
    try:
        with get_connection() as conn:
            cursor = conn.execute(
                """INSERT INTO private_documents
                   (farmer_id,application_id,draft_id,kind,category,original_name,
                    stored_name,media_type,sha256)
                   VALUES(?,?,?,?,?,?,?,?,?)""",
                (farmer_id, application_id, draft_id, DOCUMENT_CATEGORIES[category],
                 category, safe_name, stored_name, media_type, hashlib.sha256(content).hexdigest()),
            )
            document_id = cursor.lastrowid
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return {
        "document_id": document_id,
        "category": category,
        "filename": safe_name,
        "media_type": media_type,
        "size": len(content),
        "private": True,
    }


def get_private_document(document_id: int, user: dict) -> tuple[dict, Path]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM private_documents WHERE id=?", (document_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Document not found")
        owner = row["farmer_id"] == user["id"]
        staff = user["role"] in {"admin", "insurance_officer"}
        inspector = False
        if user["role"] == "inspector":
            inspector = conn.execute(
                """SELECT 1 FROM inspection_photos p JOIN inspections i
                   ON i.id=p.inspection_id WHERE p.document_id=? AND i.inspector_id=?""",
                (document_id, user["id"]),
            ).fetchone() is not None
        if not (owner or staff or inspector):
            raise HTTPException(status_code=403, detail="Access denied")

    stored_name = row["stored_name"]
    if not stored_name or Path(stored_name).name != stored_name:
        raise HTTPException(status_code=404, detail="Stored document is unavailable")
    root = PRIVATE_DIR.resolve()
    path = (root / stored_name).resolve()
    if root not in path.parents or not path.is_file():
        raise HTTPException(status_code=404, detail="Stored document is unavailable")
    return dict(row), path
