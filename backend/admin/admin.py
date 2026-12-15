"""Protected insurance administration endpoints."""
import base64
import binascii
import json
import sqlite3
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from ..auth.security import require_admin, require_insurance_staff
from ..database import get_connection
from ..applications.engine import TRANSITIONS, QuoteRequest, _record_status, calculate_quote
from .schemas import (
    ApplicationReviewUpdate,
    ClaimReviewUpdate,
    FarmerAccountUpdate,
    FarmerVerificationUpdate,
)

router = APIRouter(prefix="/admin", tags=["Insurance administration"])

APPLICATION_TRANSITIONS = {
    "pending": {"pending", "under_review", "approved", "rejected"},
    "under_review": {"pending", "under_review", "approved", "rejected"},
    "approved": {"approved"},
    "rejected": {"rejected"},
}
CLAIM_TRANSITIONS = {
    "pending": {"pending", "under_review", "inspection_required", "approved", "rejected"},
    "under_review": {"pending", "under_review", "inspection_required", "approved", "rejected"},
    "inspection_required": {
        "under_review", "inspection_required", "approved", "rejected"
    },
    "approved": {"approved", "resolved"},
    "rejected": {"rejected"},
    "resolved": {"resolved"},
}


def _record_audit(
    conn: sqlite3.Connection,
    *,
    entity_type: str,
    entity_id: int,
    action: str,
    actor_id: int,
    previous_status: str | None = None,
    new_status: str | None = None,
    reason: str | None = None,
    details: str | None = None,
) -> None:
    conn.execute(
        """
        INSERT INTO insurance_audit_log
            (entity_type, entity_id, action, previous_status, new_status,
             reason, details, actor_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            entity_type,
            entity_id,
            action,
            previous_status,
            new_status,
            reason,
            details,
            actor_id,
        ),
    )


@router.get("/overview")
def get_overview(_staff: dict = Depends(require_insurance_staff)):
    with get_connection() as conn:
        application_counts = conn.execute("""
            SELECT status, COUNT(*) AS count
            FROM applications
            GROUP BY status
        """).fetchall()
        claim_counts = conn.execute("""
            SELECT status, COUNT(*) AS count
            FROM claims
            GROUP BY status
        """).fetchall()
        totals = conn.execute("""
            SELECT
                (SELECT COUNT(*) FROM farmers WHERE role = 'farmer') AS farmers,
                (SELECT COUNT(*) FROM applications) AS applications,
                (SELECT COUNT(*) FROM claims) AS claims,
                (SELECT COALESCE(SUM(requested_amount), 0) FROM claims)
                    AS requested_claim_amount,
                (SELECT COALESCE(SUM(proposed_compensation), 0)
                 FROM claims WHERE status IN ('approved', 'resolved'))
                    AS approved_compensation,
                (SELECT COUNT(*) FROM farmers WHERE role = 'farmer'
                 AND verification_status = 'pending') AS pending_verification
        """).fetchone()
        farmer_counts = conn.execute("""
            SELECT verification_status, COUNT(*) AS count
            FROM farmers
            WHERE role = 'farmer'
            GROUP BY verification_status
        """).fetchall()
        months = conn.execute("""
            WITH months AS (
                SELECT strftime('%Y-%m', created_at) AS month
                FROM applications
                WHERE created_at >= date('now', '-11 months', 'start of month')
                UNION
                SELECT strftime('%Y-%m', created_at)
                FROM claims
                WHERE created_at >= date('now', '-11 months', 'start of month')
            )
            SELECT months.month,
                   (SELECT COUNT(*) FROM applications a
                    WHERE strftime('%Y-%m', a.created_at) = months.month)
                       AS applications,
                   (SELECT COUNT(*) FROM claims c
                    WHERE strftime('%Y-%m', c.created_at) = months.month)
                       AS claims
            FROM months
            WHERE months.month IS NOT NULL
            ORDER BY months.month
        """).fetchall()
        recent = conn.execute("""
            SELECT * FROM (
                SELECT 'application' AS type, a.id AS record_id,
                       f.full_name AS farmer_name, a.crop_name AS summary,
                       a.status, a.created_at
                FROM applications a
                JOIN farmers f ON f.id = a.farmer_id
                UNION ALL
                SELECT 'claim', c.id, f.full_name, c.damage_reason,
                       c.status, c.created_at
                FROM claims c
                JOIN applications a ON a.id = c.application_id
                JOIN farmers f ON f.id = a.farmer_id
            )
            ORDER BY created_at DESC
            LIMIT 10
        """).fetchall()

    return {
        "totals": dict(totals),
        "applications_by_status": {
            row["status"]: row["count"] for row in application_counts
        },
        "claims_by_status": {row["status"]: row["count"] for row in claim_counts},
        "farmers_by_verification": {
            row["verification_status"]: row["count"] for row in farmer_counts
        },
        "monthly_trends": [dict(row) for row in months],
        "recent_activity": [dict(row) for row in recent],
    }


@router.get("/farmers")
def list_admin_farmers(
    q: str | None = Query(default=None, max_length=200),
    verification_status: str | None = Query(
        default=None, pattern="^(pending|verified|rejected)$"
    ),
    is_active: bool | None = None,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    _staff: dict = Depends(require_insurance_staff),
):
    clauses = ["role = 'farmer'"]
    params: list[object] = []
    if q:
        clauses.append(
            "(full_name LIKE ? OR phone LIKE ? OR email LIKE ? OR address LIKE ?)"
        )
        match = f"%{q.strip()}%"
        params.extend([match] * 4)
    if verification_status:
        clauses.append("verification_status = ?")
        params.append(verification_status)
    if is_active is not None:
        clauses.append("is_active = ?")
        params.append(int(is_active))
    where = " WHERE " + " AND ".join(clauses)
    with get_connection() as conn:
        total = conn.execute(
            "SELECT COUNT(*) FROM farmers" + where,
            params,
        ).fetchone()[0]
        rows = conn.execute(
            """
            SELECT id, full_name, phone, email, address, role, is_active,
                   verification_status, verification_reason, verified_at,
                   created_at
            FROM farmers
            """
            + where
            + " ORDER BY id DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        ).fetchall()
    return {"farmers": [dict(row) for row in rows], "total": total}


@router.get("/farmers/{farmer_id}")
def get_admin_farmer(
    farmer_id: int,
    _staff: dict = Depends(require_insurance_staff),
):
    with get_connection() as conn:
        farmer = conn.execute(
            """
            SELECT id, full_name, phone, email, address, role, is_active,
                   verification_status, verification_reason, verified_at,
                   created_at
            FROM farmers WHERE id = ? AND role = 'farmer'
            """,
            (farmer_id,),
        ).fetchone()
        if farmer is None:
            raise HTTPException(status_code=404, detail="Farmer not found")
        applications = conn.execute(
            "SELECT * FROM applications WHERE farmer_id = ? ORDER BY id DESC",
            (farmer_id,),
        ).fetchall()
        claims = conn.execute(
            """
            SELECT c.* FROM claims c
            JOIN applications a ON a.id = c.application_id
            WHERE a.farmer_id = ?
            ORDER BY c.id DESC
            """,
            (farmer_id,),
        ).fetchall()
    return {
        "farmer": dict(farmer),
        "applications": [dict(row) for row in applications],
        "claims": [dict(row) for row in claims],
    }


@router.patch("/farmers/{farmer_id}/verification")
def update_farmer_verification(
    farmer_id: int,
    data: FarmerVerificationUpdate,
    staff: dict = Depends(require_insurance_staff),
):
    if data.status == "rejected" and not (data.reason and data.reason.strip()):
        raise HTTPException(
            status_code=422,
            detail="A reason is required when rejecting farmer verification",
        )
    with get_connection() as conn:
        farmer = conn.execute(
            """
            SELECT verification_status FROM farmers
            WHERE id = ? AND role = 'farmer'
            """,
            (farmer_id,),
        ).fetchone()
        if farmer is None:
            raise HTTPException(status_code=404, detail="Farmer not found")
        conn.execute(
            """
            UPDATE farmers
            SET verification_status = ?, verification_reason = ?,
                verified_at = CASE WHEN ? = 'verified'
                                   THEN CURRENT_TIMESTAMP ELSE NULL END
            WHERE id = ?
            """,
            (data.status, data.reason, data.status, farmer_id),
        )
        _record_audit(
            conn,
            entity_type="farmer",
            entity_id=farmer_id,
            action="verification_updated",
            previous_status=farmer["verification_status"],
            new_status=data.status,
            reason=data.reason,
            actor_id=staff["id"],
        )
        updated = conn.execute(
            """
            SELECT id, full_name, phone, email, address, role, is_active,
                   verification_status, verification_reason, verified_at,
                   created_at
            FROM farmers WHERE id = ?
            """,
            (farmer_id,),
        ).fetchone()
    return {"farmer": dict(updated)}


@router.patch("/farmers/{farmer_id}/status")
def update_farmer_status(
    farmer_id: int,
    data: FarmerAccountUpdate,
    staff: dict = Depends(require_admin),
):
    with get_connection() as conn:
        farmer = conn.execute(
            "SELECT is_active FROM farmers WHERE id = ? AND role = 'farmer'",
            (farmer_id,),
        ).fetchone()
        if farmer is None:
            raise HTTPException(status_code=404, detail="Farmer not found")
        conn.execute(
            "UPDATE farmers SET is_active = ? WHERE id = ?",
            (int(data.is_active), farmer_id),
        )
        _record_audit(
            conn,
            entity_type="farmer",
            entity_id=farmer_id,
            action="account_status_updated",
            previous_status="active" if farmer["is_active"] else "inactive",
            new_status="active" if data.is_active else "inactive",
            actor_id=staff["id"],
        )
        updated = conn.execute(
            """
            SELECT id, full_name, phone, email, address, role, is_active,
                   verification_status, verification_reason, verified_at,
                   created_at
            FROM farmers WHERE id = ?
            """,
            (farmer_id,),
        ).fetchone()
    return {"farmer": dict(updated)}


@router.get("/applications")
def list_admin_applications(
    q: str | None = Query(default=None, max_length=200),
    status: str | None = Query(
        default=None, pattern="^(pending|under_review|approved|rejected)$"
    ),
    workflow_status: str | None = Query(
        default=None,
        pattern="^(SUBMITTED|UNDER_REVIEW|APPROVED_AWAITING_PAYMENT|PAID_AWAITING_ISSUANCE|ACTIVE|ADDITIONAL_INFORMATION_REQUIRED|REJECTED|EXPIRED)$",
    ),
    crop: str | None = Query(default=None, max_length=100),
    location: str | None = Query(default=None, max_length=200),
    start_date: date | None = None,
    end_date: date | None = None,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    _staff: dict = Depends(require_insurance_staff),
):
    clauses: list[str] = []
    params: list[object] = []
    if q:
        clauses.append(
            "(CAST(a.id AS TEXT) LIKE ? OR a.application_ref LIKE ? OR f.full_name LIKE ? OR "
            "a.farmer_name LIKE ? OR a.address LIKE ? OR a.crop_name LIKE ? OR "
            "a.province LIKE ? OR a.district LIKE ?)"
        )
        match = f"%{q.strip()}%"
        params.extend([match] * 8)
    if status:
        clauses.append("a.status = ?")
        params.append(status)
    if workflow_status:
        clauses.append("a.workflow_status = ?")
        params.append(workflow_status)
    if crop:
        clauses.append("a.crop_name LIKE ?")
        params.append(f"%{crop.strip()}%")
    if location:
        clauses.append("a.address LIKE ?")
        params.append(f"%{location.strip()}%")
    if start_date:
        clauses.append("date(a.created_at) >= date(?)")
        params.append(start_date.isoformat())
    if end_date:
        clauses.append("date(a.created_at) <= date(?)")
        params.append(end_date.isoformat())
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    join = " FROM applications a JOIN farmers f ON f.id = a.farmer_id"
    with get_connection() as conn:
        total = conn.execute(
            "SELECT COUNT(*)" + join + where,
            params,
        ).fetchone()[0]
        rows = conn.execute(
            """
            SELECT a.*, f.full_name, f.phone, f.email AS farmer_email,
                   f.address AS farmer_address
            """
            + join
            + where
            + " ORDER BY a.id DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        ).fetchall()
    return {"applications": [dict(row) for row in rows], "total": total}


@router.patch("/applications/{application_id}/land-verification")
def update_application_land_verification(
    application_id: int,
    data: FarmerVerificationUpdate,
    staff: dict = Depends(require_insurance_staff),
):
    if data.status == "rejected" and not (data.reason and data.reason.strip()):
        raise HTTPException(status_code=422, detail="A reason is required to reject parcel verification")
    with get_connection() as conn:
        application = conn.execute(
            "SELECT land_verification_status FROM applications WHERE id = ?",
            (application_id,),
        ).fetchone()
        if application is None:
            raise HTTPException(status_code=404, detail="Application not found")
        if application["land_verification_status"] == "verified" and data.status != "verified":
            raise HTTPException(status_code=409, detail="Verified parcel decisions require an audited administrative correction")
        conn.execute(
            "UPDATE applications SET land_verification_status = ?, land_verification_reason = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (data.status, data.reason, application_id),
        )
        _record_audit(
            conn, entity_type="application", entity_id=application_id,
            action="parcel_verification_updated",
            previous_status=application["land_verification_status"],
            new_status=data.status, reason=data.reason, actor_id=staff["id"],
        )
        updated = conn.execute("SELECT * FROM applications WHERE id = ?", (application_id,)).fetchone()
    return {"application": dict(updated)}


@router.patch("/applications/{application_id}")
def review_application(
    application_id: int,
    data: ApplicationReviewUpdate,
    staff: dict = Depends(require_insurance_staff),
):
    updates = data.dict(exclude_unset=True)
    if data.status == "rejected" and not (data.reason and data.reason.strip()):
        raise HTTPException(
            status_code=422,
            detail="A rejection reason is required",
        )
    with get_connection() as conn:
        application = conn.execute(
            "SELECT * FROM applications WHERE id = ?",
            (application_id,),
        ).fetchone()
        if application is None:
            raise HTTPException(status_code=404, detail="Application not found"            )
        if data.status == "approved" and application["land_verification_status"] != "verified":
            raise HTTPException(status_code=409, detail="Parcel must be manually verified before insurance approval")
        policy_start_date = updates.get(
            "policy_start_date", application["policy_start_date"]
        )
        policy_end_date = updates.get(
            "policy_end_date", application["policy_end_date"]
        )
        if (
            policy_start_date
            and policy_end_date
            and policy_end_date < policy_start_date
        ):
            raise HTTPException(
                status_code=422,
                detail="Policy end date must not precede its start date",
            )
        coverage_limit = updates.get("coverage_limit", application["coverage_limit"])
        compensation_method = updates.get(
            "compensation_method", application["compensation_method"]
        )
        if compensation_method == "loss_capped_after_deductible" and coverage_limit is None:
            raise HTTPException(
                status_code=422,
                detail="Set a coverage limit before selecting this compensation method",
            )
        if data.status not in APPLICATION_TRANSITIONS[application["status"]]:
            raise HTTPException(
                status_code=409,
                detail=f"Cannot change application from {application['status']} to {data.status}",
            )
        next_workflow_status = (
            "ADDITIONAL_INFORMATION_REQUIRED"
            if data.status == "under_review" and updates.get("information_requested")
            else {"pending":"SUBMITTED", "under_review":"UNDER_REVIEW",
                  "approved":"APPROVED_AWAITING_PAYMENT", "rejected":"REJECTED"}[data.status]
        )
        if next_workflow_status == "ADDITIONAL_INFORMATION_REQUIRED" and not (updates.get("information_requested") or "").strip():
            raise HTTPException(status_code=422, detail="Describe the additional information required")
        current_workflow_status = application["workflow_status"] or "SUBMITTED"
        if next_workflow_status != current_workflow_status and next_workflow_status not in TRANSITIONS.get(current_workflow_status, set()):
            raise HTTPException(status_code=409, detail=f"Cannot change application from {current_workflow_status} to {next_workflow_status}")
        approved_quote = None
        if data.status == "approved":
            if staff["role"] != "insurance_officer":
                raise HTTPException(status_code=403, detail="Only an insurance officer may approve an application")
            if not application["insurance_product_id"]:
                raise HTTPException(status_code=409, detail="A configured demo insurance product is required before approval")
            if data.confirm_subsidy is None:
                raise HTTPException(status_code=422, detail="Confirm or decline the configured subsidy eligibility before approval")
            quote = calculate_quote(conn, QuoteRequest(
                insurance_product_id=application["insurance_product_id"],
                crop_name=application["crop_name"], land_area=application["land_area"],
                area_unit=application["area_unit"], crop_value=application["crop_value"],
                district=application["district"], season=application["season"],
            ))
            subsidy_rule = quote["breakdown"].get("subsidy_rule") or {}
            subsidy_available = (
                subsidy_rule.get("eligibility") == "NOT_CONFIRMED"
                and quote["estimated_subsidy"] > 0
            )
            if data.confirm_subsidy and not subsidy_available:
                raise HTTPException(status_code=409, detail="No active configured subsidy rule matches this application; subsidy cannot be confirmed")
            if not data.confirm_subsidy and subsidy_available and not (data.reason or "").strip():
                raise HTTPException(status_code=422, detail="Record a reason for declining the matching configured subsidy")
            final_subsidy = quote["estimated_subsidy"] if data.confirm_subsidy else 0.0
            final_premium = quote["estimated_premium"]
            final_contribution = round(max(final_premium - final_subsidy, 0), 2)
            if "premium_amount" in updates and updates["premium_amount"] is not None and round(updates["premium_amount"], 2) != round(final_premium, 2):
                raise HTTPException(status_code=409, detail="Approved premium is recalculated from the currently configured product and cannot be entered manually")
            approved_quote = {
                **quote,
                "quote_status": "CONFIRMED_DEMO_QUOTATION",
                "confirmed_subsidy": bool(data.confirm_subsidy),
                "approved_premium": final_premium,
                "approved_subsidy": final_subsidy,
                "approved_farmer_contribution": final_contribution,
                "approved_by": staff["id"],
                "confirmation_note": data.reason,
            }
            updates["premium_amount"] = final_premium
            updates["approved_premium"] = final_premium
            updates["approved_subsidy"] = final_subsidy
            updates["approved_farmer_contribution"] = final_contribution
            updates["approved_quote_json"] = json.dumps(approved_quote, ensure_ascii=False)
            updates["approved_quote_by"] = staff["id"]
        elif staff["role"] == "admin" and data.status in {"under_review", "rejected"}:
            # Administrators can manage records, but application decisions belong to officers.
            raise HTTPException(status_code=403, detail="Application review decisions require an insurance officer")
        if application["insurance_product_id"] is not None and data.status != "approved":
            quoted_premium = application["estimated_premium"]
            if "premium_amount" in updates and updates["premium_amount"] is not None and updates["premium_amount"] != quoted_premium:
                raise HTTPException(status_code=409, detail="Premium is calculated from the configured product rule and cannot be manually overridden")
            updates["premium_amount"] = quoted_premium
        conn.execute(
            """
            UPDATE applications
            SET status = ?, internal_notes = ?, review_reason = ?,
                information_requested = ?, requested_coverage = ?,
                coverage_limit = ?, deductible = ?, compensation_method = ?,
                premium_amount = ?, policy_start_date = ?, policy_end_date = ?,
                workflow_status = ?, updated_at = CURRENT_TIMESTAMP,
                reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP,
                approved_premium = COALESCE(?, approved_premium),
                approved_subsidy = COALESCE(?, approved_subsidy),
                approved_farmer_contribution = COALESCE(?, approved_farmer_contribution),
                approved_quote_json = COALESCE(?, approved_quote_json),
                approved_quote_at = CASE WHEN ? IS NOT NULL THEN CURRENT_TIMESTAMP ELSE approved_quote_at END,
                approved_quote_by = COALESCE(?, approved_quote_by)
            WHERE id = ?
            """,
            (
                data.status,
                updates.get("internal_notes", application["internal_notes"]),
                updates.get("reason", application["review_reason"]),
                updates.get("information_requested", application["information_requested"]),
                updates.get("requested_coverage", application["requested_coverage"]),
                coverage_limit,
                updates.get("deductible", application["deductible"]),
                compensation_method,
                updates.get("premium_amount", application["premium_amount"]),
                policy_start_date,
                policy_end_date,
                next_workflow_status,
                staff["id"],
                updates.get("approved_premium"),
                updates.get("approved_subsidy"),
                updates.get("approved_farmer_contribution"),
                updates.get("approved_quote_json"),
                updates.get("approved_quote_json"),
                updates.get("approved_quote_by"),
                application_id,
            ),
        )
        _record_audit(
            conn,
            entity_type="application",
            entity_id=application_id,
            action="application_reviewed",
            previous_status=application["status"],
            new_status=data.status,
            reason=data.reason,
            details=json.dumps({"notes": data.internal_notes, "information_requested": data.information_requested, "approved_quote": approved_quote}, ensure_ascii=False) if approved_quote or data.information_requested else (data.internal_notes or data.information_requested),
            actor_id=staff["id"],
        )
        if next_workflow_status != current_workflow_status:
            _record_status(conn, application_id, current_workflow_status, next_workflow_status, staff["id"], data.reason or updates.get("information_requested"))
        updated = conn.execute(
            "SELECT * FROM applications WHERE id = ?",
            (application_id,),
        ).fetchone()
    return {"application": dict(updated)}


@router.get("/claims")
def list_admin_claims(
    q: str | None = Query(default=None, max_length=200),
    status: str | None = Query(
        default=None,
        pattern="^(pending|under_review|inspection_required|approved|rejected|resolved)$",
    ),
    cause: str | None = Query(default=None, max_length=200),
    start_date: date | None = None,
    end_date: date | None = None,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    _staff: dict = Depends(require_insurance_staff),
):
    clauses: list[str] = []
    params: list[object] = []
    if q:
        clauses.append(
            "(CAST(c.id AS TEXT) LIKE ? OR f.full_name LIKE ? OR "
            "c.damage_reason LIKE ? OR a.crop_name LIKE ?)"
        )
        match = f"%{q.strip()}%"
        params.extend([match] * 4)
    if status:
        clauses.append("c.status = ?")
        params.append(status)
    if cause:
        clauses.append("c.damage_reason LIKE ?")
        params.append(f"%{cause.strip()}%")
    if start_date:
        clauses.append("date(c.created_at) >= date(?)")
        params.append(start_date.isoformat())
    if end_date:
        clauses.append("date(c.created_at) <= date(?)")
        params.append(end_date.isoformat())
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    join = """
        FROM claims c
        JOIN applications a ON a.id = c.application_id
        JOIN farmers f ON f.id = a.farmer_id
    """
    with get_connection() as conn:
        total = conn.execute(
            "SELECT COUNT(*)" + join + where,
            params,
        ).fetchone()[0]
        rows = conn.execute(
            """
            SELECT c.id, c.application_id, c.description, c.status,
                   c.damage_reason, c.damage_date,
                   c.photo_url IS NOT NULL AS has_evidence,
                   c.requested_amount, c.affected_area,
                   c.reported_damage_percent, c.verified_damage_percent,
                   c.verified_affected_area, c.inspection_findings,
                   c.verified_damage_amount, c.proposed_compensation,
                   c.compensation_status, c.payment_status,
                   c.rejection_reason, c.payment_reference, c.paid_at,
                   c.reviewed_by, c.reviewed_at, c.created_at,
                   a.farmer_id, a.crop_name, a.address,
                   a.requested_coverage, a.coverage_limit, a.deductible,
                   a.compensation_method, a.status AS application_status,
                   f.full_name, f.phone
            """
            + join
            + where
            + " ORDER BY c.id DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        ).fetchall()
    return {"claims": [dict(row) for row in rows], "total": total}


@router.get("/claims/{claim_id}/evidence")
def get_claim_evidence(
    claim_id: int,
    _staff: dict = Depends(require_insurance_staff),
):
    with get_connection() as conn:
        claim = conn.execute(
            "SELECT photo_url FROM claims WHERE id = ?",
            (claim_id,),
        ).fetchone()
    if claim is None:
        raise HTTPException(status_code=404, detail="Claim not found")
    photo_url = claim["photo_url"]
    if not photo_url:
        raise HTTPException(status_code=404, detail="No evidence image is attached")
    header, separator, encoded_image = photo_url.partition(",")
    media_type = {
        "data:image/jpeg;base64": "image/jpeg",
        "data:image/png;base64": "image/png",
        "data:image/webp;base64": "image/webp",
    }.get(header)
    if not separator or not media_type:
        raise HTTPException(
            status_code=415,
            detail="This evidence format cannot be previewed securely",
        )
    try:
        image_bytes = base64.b64decode(encoded_image, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=422, detail="Evidence image data is invalid")
    if len(image_bytes) > 2 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Evidence image exceeds the preview size limit")
    image_valid = (
        media_type == "image/jpeg" and image_bytes.startswith(b"\xff\xd8\xff")
        or media_type == "image/png" and image_bytes.startswith(b"\x89PNG\r\n\x1a\n")
        or media_type == "image/webp"
        and image_bytes.startswith(b"RIFF")
        and image_bytes[8:12] == b"WEBP"
    )
    if not image_valid:
        raise HTTPException(status_code=415, detail="Evidence content is not a supported image")
    return Response(
        content=image_bytes,
        media_type=media_type,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline",
        },
    )


@router.patch("/claims/{claim_id}")
def review_claim(
    claim_id: int,
    data: ClaimReviewUpdate,
    staff: dict = Depends(require_insurance_staff),
):
    updates = data.dict(exclude_unset=True)
    if data.status == "rejected" and not (data.reason and data.reason.strip()):
        raise HTTPException(status_code=422, detail="A rejection reason is required")
    if data.status == "approved" and data.proposed_compensation is None:
        raise HTTPException(
            status_code=422,
            detail="Enter a proposed compensation amount before approval",
        )
    if data.payment_status == "paid" and not (
        data.payment_reference and data.payment_reference.strip()
    ):
        raise HTTPException(
            status_code=422,
            detail="A transaction reference is required to record payment",
        )
    with get_connection() as conn:
        claim = conn.execute(
            "SELECT * FROM claims WHERE id = ?",
            (claim_id,),
        ).fetchone()
        if claim is None:
            raise HTTPException(status_code=404, detail="Claim not found")
        if data.status not in CLAIM_TRANSITIONS[claim["status"]]:
            raise HTTPException(
                status_code=409,
                detail=f"Cannot change claim from {claim['status']} to {data.status}",
            )
        if data.status == "approved":
            insured = conn.execute(
                "SELECT a.status,a.policy_start_date,a.policy_end_date,a.coverage_limit,c.damage_date "
                "FROM applications a JOIN claims c ON c.application_id=a.id WHERE c.id=?",
                (claim_id,),
            ).fetchone()
            if (not insured or insured["status"] != "approved" or not insured["policy_start_date"]
                    or not insured["policy_end_date"] or not insured["damage_date"]
                    or not (insured["policy_start_date"] <= insured["damage_date"] <= insured["policy_end_date"])):
                raise HTTPException(status_code=409, detail="The insured policy and loss date must be within confirmed policy dates before claim approval")
            if not data.policy_eligibility_confirmed:
                raise HTTPException(status_code=409, detail="Confirm policy coverage for the reported cause of loss before claim approval")
            verified_area = updates.get("verified_affected_area", claim["verified_affected_area"])
            verified_percent = updates.get("verified_damage_percent", claim["verified_damage_percent"])
            findings = updates.get("inspection_findings", claim["inspection_findings"])
            if verified_area is None or verified_percent is None or not (findings or "").strip():
                raise HTTPException(status_code=409, detail="Record authorized field findings, verified affected area, and verified damage percentage before claim approval")
        payment_status = updates.get("payment_status", claim["payment_status"])
        if payment_status == "paid" and data.status not in {"approved", "resolved"}:
            raise HTTPException(
                status_code=409,
                detail="A claim must be approved before payment is recorded",
            )
        if payment_status == "paid" and not (
            updates.get("payment_reference", claim["payment_reference"]) or ""
        ).strip():
            raise HTTPException(
                status_code=422,
                detail="A payment transaction reference is required",
            )
        if claim["payment_status"] == "paid" and payment_status == "paid" and updates.get("payment_reference", claim["payment_reference"]) != claim["payment_reference"]:
            raise HTTPException(status_code=409, detail="A recorded payment cannot be replaced or paid twice")

        policy = conn.execute(
            """
            SELECT a.coverage_limit, a.deductible, a.compensation_method
            FROM applications AS a
            JOIN claims AS c ON c.application_id = a.id
            WHERE c.id = ?
            """,
            (claim_id,),
        ).fetchone()
        proposed_compensation = updates.get(
            "proposed_compensation", claim["proposed_compensation"]
        )
        verified_damage_amount = updates.get(
            "verified_damage_amount", claim["verified_damage_amount"]
        )
        if proposed_compensation is not None and policy is not None:
            coverage_limit = policy["coverage_limit"]
            if (
                coverage_limit is not None
                and proposed_compensation > coverage_limit
            ):
                raise HTTPException(
                    status_code=422,
                    detail="Proposed compensation cannot exceed the policy coverage limit",
                )
            if policy["compensation_method"] == "loss_capped_after_deductible":
                if coverage_limit is None:
                    raise HTTPException(
                        status_code=422,
                        detail="The configured compensation rule requires a policy coverage limit",
                    )
                if verified_damage_amount is None:
                    raise HTTPException(
                        status_code=422,
                        detail="Record verified damage before calculating compensation",
                    )
                deductible = float(policy["deductible"] or 0)
                expected = min(
                    max(float(verified_damage_amount) - deductible, 0),
                    float(coverage_limit),
                )
                if round(float(proposed_compensation), 2) != round(expected, 2):
                    raise HTTPException(
                        status_code=422,
                        detail="Proposed compensation must match the configured policy-rule estimate",
                    )
        conn.execute(
            """
            UPDATE claims
            SET status = ?, reported_damage_percent = ?, affected_area = ?,
                verified_damage_percent = ?, verified_affected_area = ?,
                inspection_findings = ?, verified_damage_amount = ?,
                proposed_compensation = ?, rejection_reason = ?,
                payment_status = ?, payment_reference = ?,
                paid_at = CASE WHEN ? = 'paid'
                               THEN COALESCE(paid_at, CURRENT_TIMESTAMP)
                               ELSE NULL END,
                reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (
                data.status,
                updates.get("reported_damage_percent", claim["reported_damage_percent"]),
                updates.get("affected_area", claim["affected_area"]),
                updates.get("verified_damage_percent", claim["verified_damage_percent"]),
                updates.get("verified_affected_area", claim["verified_affected_area"]),
                updates.get("inspection_findings", claim["inspection_findings"]),
                verified_damage_amount,
                proposed_compensation,
                updates.get("reason", claim["rejection_reason"]),
                payment_status,
                updates.get("payment_reference", claim["payment_reference"]),
                payment_status,
                staff["id"],
                claim_id,
            ),
        )
        _record_audit(
            conn,
            entity_type="claim",
            entity_id=claim_id,
            action="claim_reviewed",
            previous_status=claim["status"],
            new_status=data.status,
            reason=data.reason,
            details=data.inspection_findings,
            actor_id=staff["id"],
        )
        updated = conn.execute(
            "SELECT * FROM claims WHERE id = ?",
            (claim_id,),
        ).fetchone()
    return {"claim": dict(updated)}


@router.get("/audit")
def list_audit_events(
    entity_type: str | None = Query(
        default=None, pattern="^(farmer|application|claim)$"
    ),
    entity_id: int | None = Query(default=None, gt=0),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _staff: dict = Depends(require_insurance_staff),
):
    clauses: list[str] = []
    params: list[object] = []
    if entity_type:
        clauses.append("entity_type = ?")
        params.append(entity_type)
    if entity_id is not None:
        clauses.append("entity_id = ?")
        params.append(entity_id)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    event_where = where.replace("entity_type", "l.entity_type").replace(
        "entity_id", "l.entity_id"
    )
    with get_connection() as conn:
        total = conn.execute(
            "SELECT COUNT(*) FROM insurance_audit_log" + where,
            params,
        ).fetchone()[0]
        rows = conn.execute(
            """
            SELECT l.*, f.full_name AS actor_name
            FROM insurance_audit_log l
            JOIN farmers f ON f.id = l.actor_id
            """
            + event_where
            + " ORDER BY l.id DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        ).fetchall()
    return {"events": [dict(row) for row in rows], "total": total}


@router.get("/reports")
def get_reports(
    start_date: date | None = None,
    end_date: date | None = None,
    _staff: dict = Depends(require_insurance_staff),
):
    if start_date and end_date and end_date < start_date:
        raise HTTPException(
            status_code=422,
            detail="End date must be on or after start date",
        )
    app_clauses: list[str] = []
    claim_clauses: list[str] = []
    farmer_clauses: list[str] = ["f.role = 'farmer'"]
    verification_clauses: list[str] = [
        "entity_type = 'farmer'",
        "action = 'verification_updated'",
    ]
    app_params: list[object] = []
    claim_params: list[object] = []
    farmer_params: list[object] = []
    verification_params: list[object] = []
    if start_date:
        app_clauses.append("date(a.created_at) >= date(?)")
        claim_clauses.append("date(c.created_at) >= date(?)")
        farmer_clauses.append("date(f.created_at) >= date(?)")
        verification_clauses.append("date(log.created_at) >= date(?)")
        app_params.append(start_date.isoformat())
        claim_params.append(start_date.isoformat())
        farmer_params.append(start_date.isoformat())
        verification_params.append(start_date.isoformat())
    if end_date:
        app_clauses.append("date(a.created_at) <= date(?)")
        claim_clauses.append("date(c.created_at) <= date(?)")
        farmer_clauses.append("date(f.created_at) <= date(?)")
        verification_clauses.append("date(log.created_at) <= date(?)")
        app_params.append(end_date.isoformat())
        claim_params.append(end_date.isoformat())
        farmer_params.append(end_date.isoformat())
        verification_params.append(end_date.isoformat())
    app_where = " WHERE " + " AND ".join(app_clauses) if app_clauses else ""
    claim_where = " WHERE " + " AND ".join(claim_clauses) if claim_clauses else ""
    farmer_where = " WHERE " + " AND ".join(farmer_clauses)
    verification_where = " WHERE " + " AND ".join(verification_clauses)
    with get_connection() as conn:
        applications = conn.execute(
            """
            SELECT a.id, a.created_at, a.status, a.crop_name, a.address,
                   a.land_area, a.area_unit, a.requested_coverage,
                   f.full_name AS farmer_name
            FROM applications a JOIN farmers f ON f.id = a.farmer_id
            """
            + app_where
            + " ORDER BY a.created_at DESC LIMIT 5000",
            app_params,
        ).fetchall()
        claims = conn.execute(
            """
            SELECT c.id, c.created_at, c.reviewed_at, c.status, c.damage_reason, c.damage_date,
                   c.requested_amount, c.proposed_compensation,
                   a.crop_name, a.address, f.full_name AS farmer_name
            FROM claims c
            JOIN applications a ON a.id = c.application_id
            JOIN farmers f ON f.id = a.farmer_id
            """
            + claim_where
            + " ORDER BY c.created_at DESC LIMIT 5000",
            claim_params,
        ).fetchall()
        farmers = conn.execute(
            """
            SELECT f.id, f.full_name, f.address, f.verification_status,
                   f.created_at
            FROM farmers f
            """
            + farmer_where
            + " ORDER BY f.created_at DESC LIMIT 5000",
            farmer_params,
        ).fetchall()
        verifications = conn.execute(
            """
            SELECT log.id, log.entity_id AS farmer_id, log.previous_status,
                   log.new_status, log.reason, log.created_at,
                   farmers.full_name AS farmer_name
            FROM insurance_audit_log AS log
            LEFT JOIN farmers ON farmers.id = log.entity_id
            """
            + verification_where
            + " ORDER BY log.created_at DESC LIMIT 5000",
            verification_params,
        ).fetchall()
    return {
        "applications": [dict(row) for row in applications],
        "claims": [dict(row) for row in claims],
        "farmers": [dict(row) for row in farmers],
        "verifications": [dict(row) for row in verifications],
        "truncated": (
            len(applications) == 5000
            or len(claims) == 5000
            or len(farmers) == 5000
            or len(verifications) == 5000
        ),
    }
