"""Crop damage claims."""
import base64
import binascii
import sqlite3

from fastapi import APIRouter, Depends, HTTPException

from ..auth.security import get_current_user, require_insurance_staff
from ..database import get_connection
from ..applications.schemas import ClaimStatus
from .schemas import ClaimRequest

router = APIRouter(prefix="/claims", tags=["Claims"])


@router.post("", status_code=201)
def create_claim(
    data: ClaimRequest,
    user: dict = Depends(get_current_user),
):
    if data.photo_url:
        header, separator, encoded_image = data.photo_url.partition(",")
        if (
            not separator
            or header not in {
                "data:image/jpeg;base64",
                "data:image/png;base64",
                "data:image/webp;base64",
            }
        ):
            raise HTTPException(
                status_code=422,
                detail="Evidence must be a JPEG, PNG, or WebP image",
            )
        try:
            image_bytes = base64.b64decode(encoded_image, validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(
                status_code=422,
                detail="Evidence image data is invalid",
            )
        if len(image_bytes) > 2 * 1024 * 1024:
            raise HTTPException(
                status_code=422,
                detail="Evidence image must be 2 MB or smaller",
            )
        signatures = {
            "data:image/jpeg;base64": image_bytes.startswith(b"\xff\xd8\xff"),
            "data:image/png;base64": image_bytes.startswith(b"\x89PNG\r\n\x1a\n"),
            "data:image/webp;base64": (
                image_bytes.startswith(b"RIFF")
                and image_bytes[8:12] == b"WEBP"
            ),
        }
        if not signatures[header]:
            raise HTTPException(
                status_code=422,
                detail="Evidence content does not match its image type",
            )
    try:
        with get_connection() as conn:
            application = conn.execute(
                "SELECT a.id, a.farmer_id, a.status, (SELECT p.policy_status FROM demo_policies p WHERE p.application_id=a.id) AS demo_policy_status FROM applications a WHERE a.id = ?",
                (data.application_id,),
            ).fetchone()

            if application is None:
                raise HTTPException(
                    status_code=404,
                    detail="Insurance application not found",
                )

            if user["role"] != "farmer":
                raise HTTPException(
                    status_code=403,
                    detail="Only farmers may submit crop damage claims",
                )
            if application["farmer_id"] != user["id"]:
                raise HTTPException(status_code=403, detail="Access denied")
            if application["status"] != "approved":
                raise HTTPException(
                    status_code=409,
                    detail="A claim can only be submitted for an approved insurance application",
                )
            if application["demo_policy_status"] == "CANCELLED_DEMO":
                raise HTTPException(status_code=409, detail="Claims cannot be filed against a cancelled demonstration policy")

            # Populate the old required description column too.
            cursor = conn.execute(
                """
                INSERT INTO claims
                (
                    application_id,
                    description,
                    status,
                    damage_reason,
                    damage_date,
                    photo_url,
                    requested_amount
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    data.application_id,
                    data.description or data.damage_reason,
                    "under_review",
                    data.damage_reason,
                    data.damage_date,
                    data.photo_url,
                    data.requested_amount,
                ),
            )

            row = conn.execute(
                "SELECT * FROM claims WHERE id = ?",
                (cursor.lastrowid,),
            ).fetchone()

        return {
            "message": "Claim submitted successfully",
            "claim": dict(row),
        }

    except HTTPException:
        raise

    except sqlite3.Error as e:
        print("DATABASE ERROR:", repr(e))
        raise HTTPException(
            status_code=500,
            detail=f"Database error: {e}",
        )


@router.get("")
def list_claims(
    farmer_id: int | None = None,
    user: dict = Depends(get_current_user),
):
    if user["role"] != "admin":
        if farmer_id is not None and farmer_id != user["id"]:
            raise HTTPException(status_code=403, detail="Access denied")
        farmer_id = user["id"]
    sql = """
        SELECT claims.*, applications.farmer_id, applications.crop_name,
               farmers.full_name, farmers.phone
        FROM claims
        JOIN applications ON applications.id = claims.application_id
        JOIN farmers ON farmers.id = applications.farmer_id
    """
    params = ()
    if farmer_id is not None:
        sql += " WHERE applications.farmer_id = ?"
        params = (farmer_id,)
    sql += " ORDER BY claims.id DESC"

    with get_connection() as conn:
        rows = conn.execute(sql, params).fetchall()

    return {"claims": [dict(row) for row in rows]}


@router.get("/{claim_id}")
def get_claim(
    claim_id: int,
    user: dict = Depends(get_current_user),
):
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT claims.*, applications.farmer_id
            FROM claims
            JOIN applications ON applications.id = claims.application_id
            WHERE claims.id = ?
            """,
            (claim_id,),
        ).fetchone()

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Claim not found",
        )

    if user["role"] != "admin" and row["farmer_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Access denied")
    return dict(row)


@router.patch("/{claim_id}/status")
def update_claim_status(
    claim_id: int,
    data: ClaimStatus,
    _staff: dict = Depends(require_insurance_staff),
):
    if data.status == "approved":
        raise HTTPException(
            status_code=409,
            detail="Use the authorized claim review workflow with policy eligibility and field findings before approval",
        )
    with get_connection() as conn:
        cursor = conn.execute(
            """
            UPDATE claims
            SET status = ?
            WHERE id = ?
            """,
            (data.status, claim_id),
        )

        if cursor.rowcount == 0:
            raise HTTPException(
                status_code=404,
                detail="Claim not found",
            )

        row = conn.execute(
            "SELECT * FROM claims WHERE id = ?",
            (claim_id,),
        ).fetchone()

    return {
        "message": "Claim status updated",
        "claim": dict(row),
    }
