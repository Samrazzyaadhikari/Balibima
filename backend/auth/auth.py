"""Authentication: farmer registration and login (phone + password)."""
import sqlite3
import time

from fastapi import APIRouter, Depends, HTTPException

from ..database import get_connection
from .schemas import LoginRequest, RegisterRequest
from .security import (
    create_token,
    hash_password,
    normalize_phone,
    verify_password,
    get_current_user,
)

router = APIRouter(prefix="/auth", tags=["Auth"])


@router.post("/logout")
def logout(user: dict = Depends(get_current_user)):
    with get_connection() as conn:
        conn.execute(
            "UPDATE auth_sessions SET revoked_at = ? WHERE token_id = ? AND revoked_at IS NULL",
            (int(time.time()), user["_session_id"]),
        )
    return {"message": "Logged out successfully"}


@router.post("/register", status_code=201)
def register(data: RegisterRequest):
    phone = normalize_phone(data.phone)
    if not 7 <= len(phone) <= 15:
        raise HTTPException(
            status_code=422,
            detail="Enter a valid phone number",
        )

    try:
        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if any(normalize_phone(existing[0]) == phone for existing in conn.execute("SELECT phone FROM farmers")):
                raise HTTPException(status_code=409, detail="This phone number is already registered")
            cursor = conn.execute(
                """
                INSERT INTO farmers
                (full_name, phone, email, address, password_hash)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    data.full_name,
                    phone,
                    data.email,
                    data.address,
                    hash_password(data.password),
                ),
            )

            row = conn.execute(
                """
                SELECT id, full_name, phone, email, address, role,
                       verification_status
                FROM farmers WHERE id = ?
                """,
                (cursor.lastrowid,),
            ).fetchone()

        return {
            "message": "Farmer registered successfully. You can now log in.",
            "farmer": dict(row),
            "token": create_token(row["id"]),
        }

    except sqlite3.IntegrityError:
        raise HTTPException(
            status_code=409,
            detail="This phone number is already registered",
        )


@router.post("/login")
def login(data: LoginRequest):
    phone = normalize_phone(data.phone)

    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM farmers WHERE phone = ?",
            (phone,),
        ).fetchone()

    if row is None or not verify_password(
        data.password, row["password_hash"]
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid phone number or password",
        )

    if not row["is_active"]:
        raise HTTPException(status_code=403, detail="This account is inactive")

    farmer = {k: row[k] for k in row.keys() if k != "password_hash"}
    return {
        "message": "Login successful",
        "token": create_token(row["id"]),
        "farmer": farmer,
    }
