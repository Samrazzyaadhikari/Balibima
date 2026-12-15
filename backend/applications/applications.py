"""Insurance applications."""
import sqlite3

from fastapi import APIRouter, Depends, HTTPException

from ..auth.security import get_current_user, require_insurance_staff
from ..database import get_connection
from .schemas import ApplicationStatus, InsuranceApplication
from .engine import submit_application_record, transition_application_record

router = APIRouter(prefix="/applications", tags=["Applications"])


@router.post("", status_code=201)
def create_application(
    data: InsuranceApplication,
    user: dict = Depends(get_current_user),
):
    try:
        row = submit_application_record(data, user)
        return {
            "message": "Insurance application submitted successfully",
            "application": row,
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
def list_applications(
    farmer_id: int | None = None,
    user: dict = Depends(get_current_user),
):
    if user["role"] == "inspector":
        if farmer_id is not None and not (farmer_id == user["id"] and user["role"] == "farmer"):
            raise HTTPException(status_code=403, detail="Inspectors can only view assigned applications")
        sql = """
            SELECT DISTINCT applications.*, farmers.full_name, farmers.phone
            FROM applications
            JOIN farmers ON farmers.id = applications.farmer_id
            JOIN inspections ON inspections.application_id = applications.id
            WHERE inspections.inspector_id = ?
            ORDER BY applications.id DESC
        """
        with get_connection() as conn:
            rows = conn.execute(sql, (user["id"],)).fetchall()
        return {"applications": [dict(row) for row in rows]}
    if user["role"] not in {"admin", "insurance_officer"}:
        if farmer_id is not None and farmer_id != user["id"]:
            raise HTTPException(status_code=403, detail="Access denied")
        farmer_id = user["id"]
    sql = """
        SELECT applications.*, farmers.full_name, farmers.phone
        FROM applications
        JOIN farmers ON farmers.id = applications.farmer_id
    """
    params = ()
    if farmer_id is not None:
        sql += " WHERE applications.farmer_id = ?"
        params = (farmer_id,)
    sql += " ORDER BY applications.id DESC"

    with get_connection() as conn:
        rows = conn.execute(sql, params).fetchall()

    return {"applications": [dict(row) for row in rows]}


@router.get("/{application_id}")
def get_application(
    application_id: int,
    user: dict = Depends(get_current_user),
):
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM applications WHERE id = ?",
            (application_id,),
        ).fetchone()

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Application not found",
        )

    if user["role"] == "inspector":
        with get_connection() as conn:
            assigned = conn.execute("SELECT 1 FROM inspections WHERE application_id=? AND inspector_id=?", (application_id, user["id"])).fetchone()
        if not assigned:
            raise HTTPException(status_code=403, detail="Inspectors can only view assigned applications")
    elif user["role"] not in {"admin", "insurance_officer"} and row["farmer_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Access denied")
    return dict(row)


@router.patch("/{application_id}/status")
def update_application_status(
    application_id: int,
    data: ApplicationStatus,
    _staff: dict = Depends(require_insurance_staff),
):
    target={"approved":"APPROVED_AWAITING_PAYMENT","rejected":"REJECTED"}.get(data.status)
    if target is None:
        raise HTTPException(status_code=422,detail="Use the application workflow transition endpoint")
    row=transition_application_record(application_id,target,_staff)

    return {
        "message": "Application status updated",
        "application": row,
    }
