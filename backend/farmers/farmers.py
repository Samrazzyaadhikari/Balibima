"""Farmer profiles (password hash is never returned)."""
from fastapi import APIRouter, Depends, HTTPException

from ..database import get_connection
from ..auth.security import get_current_user, require_admin
from ..auth.schemas import FarmerProfileUpdate

router = APIRouter(prefix="/farmers", tags=["Farmers"])


@router.get("/me")
def get_my_profile(user: dict = Depends(get_current_user)):
    with get_connection() as conn:
        row = conn.execute(
            "SELECT id, full_name, phone, email, address, role, is_active, verification_status FROM farmers WHERE id = ?",
            (user["id"],),
        ).fetchone()
    return dict(row)


@router.patch("/me")
def update_my_profile(data: FarmerProfileUpdate, user: dict = Depends(get_current_user)):
    changes = {key: value.strip() if value is not None else None
               for key, value in data.dict(exclude_unset=True).items()}
    if not changes:
        raise HTTPException(status_code=422, detail="Provide at least one profile field")
    for key, value in changes.items():
        if value is not None and not value:
            raise HTTPException(status_code=422, detail=f"{key} cannot be blank")
    with get_connection() as conn:
        conn.execute(
            "UPDATE farmers SET " + ", ".join(f"{key} = ?" for key in changes) + " WHERE id = ?",
            (*changes.values(), user["id"]),
        )
        row = conn.execute(
            "SELECT id, full_name, phone, email, address, role, is_active, verification_status FROM farmers WHERE id = ?",
            (user["id"],),
        ).fetchone()
    return dict(row)


@router.get("")
def list_farmers(_admin: dict = Depends(require_admin)):
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, full_name, phone, email, address FROM farmers ORDER BY id DESC"
        ).fetchall()

    return {"farmers": [dict(row) for row in rows]}


@router.get("/{farmer_id}")
def get_farmer(
    farmer_id: int,
    user: dict = Depends(get_current_user),
):
    with get_connection() as conn:
        row = conn.execute(
            "SELECT id, full_name, phone, email, address FROM farmers WHERE id = ?",
            (farmer_id,),
        ).fetchone()

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Farmer not found",
        )

    if user["role"] != "admin" and user["id"] != farmer_id:
        raise HTTPException(status_code=403, detail="Access denied")
    return dict(row)
