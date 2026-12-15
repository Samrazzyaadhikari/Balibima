"""Explicitly nonfinancial payment simulation for approved applications."""
import os
import uuid
from enum import Enum

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Extra

from ..applications.engine import _record_status
from ..auth.security import get_current_user
from ..database import get_connection

router = APIRouter(prefix="/payments", tags=["Demonstration payments"])


class SimulationOutcome(str, Enum):
    success = "success"
    failed = "failed"
    cancelled = "cancelled"


class SimulationRequest(BaseModel):
    attempt_id: uuid.UUID
    outcome: SimulationOutcome

    class Config:
        extra = Extra.forbid


def _require_simulation_enabled() -> None:
    environment = os.getenv("BALIBIMA_ENV", "").strip().lower()
    enabled = os.getenv("BALIBIMA_DEMO_PAYMENTS_ENABLED", "").strip().lower()
    if environment not in {"development", "local", "test"} or enabled not in {"1", "true", "yes"}:
        raise HTTPException(status_code=503, detail="Demonstration payment simulation is disabled")


def _serialize_payment(row):
    result = dict(row)
    result["payment_mode"] = "DEMO_SIMULATION"
    return result


@router.get("/applications/{application_id}")
def payment_summary(application_id: int, user: dict = Depends(get_current_user)):
    if user["role"] != "farmer":
        raise HTTPException(status_code=403, detail="Farmer access required")
    with get_connection() as conn:
        app = conn.execute(
            """SELECT a.id,a.farmer_id,a.application_ref,a.crop_name,a.crop_value,
                      a.workflow_status,a.approved_premium,a.approved_subsidy,
                      a.approved_farmer_contribution,a.approved_quote_json,
                      p.name AS provider_name,p.is_fictional
               FROM applications a
               LEFT JOIN insurance_products ip ON ip.id=a.insurance_product_id
               LEFT JOIN insurance_providers p ON p.id=ip.provider_id
               WHERE a.id=?""",
            (application_id,),
        ).fetchone()
        if not app:
            raise HTTPException(status_code=404, detail="Application not found")
        if app["farmer_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Access denied")
        attempts = conn.execute(
            "SELECT payment_reference,receipt_reference,amount,currency,payment_mode,status,created_at,confirmed_at FROM demo_payment_records WHERE application_id=? AND farmer_id=? ORDER BY id DESC",
            (application_id, user["id"]),
        ).fetchall()
    return {"application": dict(app), "payments": [_serialize_payment(row) for row in attempts],
            "payment_mode": "DEMO_SIMULATION", "simulation_enabled": _simulation_enabled()}


def _simulation_enabled() -> bool:
    environment = os.getenv("BALIBIMA_ENV", "").strip().lower()
    enabled = os.getenv("BALIBIMA_DEMO_PAYMENTS_ENABLED", "").strip().lower()
    return environment in {"development", "local", "test"} and enabled in {"1", "true", "yes"}


@router.get("")
def farmer_payments(user: dict = Depends(get_current_user)):
    if user["role"] != "farmer":
        raise HTTPException(status_code=403, detail="Farmer access required")
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT pay.id,pay.payment_reference,pay.receipt_reference,
                      pay.application_id,a.application_ref,a.crop_name,pay.amount,
                      pay.currency,pay.payment_mode,pay.status,pay.created_at,pay.confirmed_at
               FROM demo_payment_records pay JOIN applications a ON a.id=pay.application_id
               WHERE pay.farmer_id=? ORDER BY pay.id DESC""",
            (user["id"],),
        ).fetchall()
    return {"payments": [_serialize_payment(row) for row in rows]}


@router.post("/applications/{application_id}/simulate", status_code=201)
def simulate_payment(application_id: int, data: SimulationRequest, user: dict = Depends(get_current_user)):
    if user["role"] != "farmer":
        raise HTTPException(status_code=403, detail="Farmer access required")
    _require_simulation_enabled()
    attempt_id = str(data.attempt_id)
    with get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE")
        existing = conn.execute(
            "SELECT * FROM demo_payment_records WHERE attempt_id=?",
            (attempt_id,),
        ).fetchone()
        if existing:
            if existing["farmer_id"] != user["id"] or existing["application_id"] != application_id:
                raise HTTPException(status_code=409, detail="Attempt identifier has already been used")
            conn.execute(
                "INSERT INTO demo_payment_events(payment_id,event_type,details,actor_id) VALUES(?,?,?,?)",
                (existing["id"], "IDEMPOTENT_REPLAY", "Repeated client attempt identifier", user["id"]),
            )
            return {"payment": _serialize_payment(existing), "application_status": "PAID_AWAITING_ISSUANCE" if existing["status"] == "SUCCESS" else "APPROVED_AWAITING_PAYMENT", "replayed": True}

        app = conn.execute("SELECT * FROM applications WHERE id=?", (application_id,)).fetchone()
        if not app:
            raise HTTPException(status_code=404, detail="Application not found")
        if app["farmer_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Access denied")
        if app["workflow_status"] != "APPROVED_AWAITING_PAYMENT":
            raise HTTPException(status_code=409, detail="Only approved applications awaiting payment can use this simulation")
        amount = app["approved_farmer_contribution"]
        if amount is None or amount < 0 or app["approved_premium"] is None:
            raise HTTPException(status_code=409, detail="A backend-approved quotation is required")
        if conn.execute("SELECT 1 FROM demo_payment_records WHERE application_id=? AND status='SUCCESS'", (application_id,)).fetchone():
            raise HTTPException(status_code=409, detail="This application already has a successful demo payment")

        payment_ref = f"DEMO-PAY-{uuid.uuid4().hex[:16].upper()}"
        receipt_ref = f"DEMO-RCPT-{uuid.uuid4().hex[:16].upper()}" if data.outcome == SimulationOutcome.success else None
        status = data.outcome.value.upper()
        row = conn.execute(
            """INSERT INTO demo_payment_records
               (payment_reference,receipt_reference,attempt_id,application_id,farmer_id,amount,currency,payment_mode,status,confirmed_at)
               VALUES(?,?,?,?,?,?,'NPR','DEMO_SIMULATION',?,CASE WHEN ?='SUCCESS' THEN CURRENT_TIMESTAMP ELSE NULL END)
               RETURNING *""",
            (payment_ref, receipt_ref, attempt_id, application_id, user["id"], amount, status, status),
        ).fetchone()
        conn.execute(
            "INSERT INTO demo_payment_events(payment_id,event_type,details,actor_id) VALUES(?,?,?,?)",
            (row["id"], status, "Simulated outcome; no funds transferred", user["id"]),
        )
        application_status = "APPROVED_AWAITING_PAYMENT"
        if status == "SUCCESS":
            changed = conn.execute(
                "UPDATE applications SET workflow_status='PAID_AWAITING_ISSUANCE',status='approved',updated_at=CURRENT_TIMESTAMP WHERE id=? AND farmer_id=? AND workflow_status='APPROVED_AWAITING_PAYMENT'",
                (application_id, user["id"]),
            )
            if changed.rowcount != 1:
                raise HTTPException(status_code=409, detail="Application status changed during payment attempt")
            _record_status(conn, application_id, "APPROVED_AWAITING_PAYMENT", "PAID_AWAITING_ISSUANCE", user["id"], payment_ref)
            application_status = "PAID_AWAITING_ISSUANCE"
    return {"payment": _serialize_payment(row), "application_status": application_status, "replayed": False}
