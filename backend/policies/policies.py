"""Authorized issuance of private, non-binding demonstration policy records."""
import io
import json
import os
import uuid
from datetime import date, timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import simpleSplit
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

from ..applications.engine import _record_status
from ..auth.security import get_current_user
from ..database import get_connection

router = APIRouter(prefix="/policies", tags=["Demonstration policies"])
DISCLAIMER = "DEMONSTRATION ONLY — NOT A VALID INSURANCE POLICY"
CONDITIONS = (
    "Non-binding demonstration document only. This record is not issued by a licensed insurer, "
    "does not create insurance coverage, and cannot be used as proof of insurance. No real premium "
    "was collected. Eligibility, coverage terms, loss events, and any claim require separate "
    "review by an authorized insurer. The demo coverage dates are for software demonstration only."
)


class PolicyCancellation(BaseModel):
    reason: str = Field(min_length=1, max_length=1000)


def _officer(user: dict) -> None:
    if user.get("role") != "insurance_officer":
        raise HTTPException(status_code=403, detail="Insurance officer access required")


def _expire_due_policies(conn) -> None:
    today = date.today().isoformat()
    rows = conn.execute(
        "SELECT id,application_id,issued_by FROM demo_policies WHERE policy_status='ACTIVE_DEMO' AND coverage_end_date < ?",
        (today,),
    ).fetchall()
    for row in rows:
        changed = conn.execute(
            "UPDATE demo_policies SET policy_status='EXPIRED_DEMO' WHERE id=? AND policy_status='ACTIVE_DEMO'",
            (row["id"],),
        )
        if changed.rowcount:
            app = conn.execute("SELECT workflow_status FROM applications WHERE id=?", (row["application_id"],)).fetchone()
            if app and app["workflow_status"] == "ACTIVE":
                conn.execute("UPDATE applications SET workflow_status='EXPIRED',updated_at=CURRENT_TIMESTAMP WHERE id=?", (row["application_id"],))
                _record_status(conn, row["application_id"], "ACTIVE", "EXPIRED", row["issued_by"], "Demonstration coverage period ended")
            conn.execute(
                "INSERT INTO demo_policy_events(policy_id,event_type,details,actor_id) VALUES(?,?,?,?)",
                (row["id"], "EXPIRED_DEMO", "Demonstration coverage end date reached", row["issued_by"]),
            )


def _policy(conn, policy_id: int, user: dict):
    row = conn.execute("SELECT * FROM demo_policies WHERE id=?", (policy_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Demonstration policy not found")
    if user.get("role") == "farmer" and row["farmer_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Access denied")
    if user.get("role") not in {"farmer", "admin", "insurance_officer"}:
        raise HTTPException(status_code=403, detail="Access denied")
    return dict(row)


@router.post("/applications/{application_id}/issue", status_code=201)
def issue_demo_policy(application_id: int, user: dict = Depends(get_current_user)):
    _officer(user)
    with get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE")
        existing = conn.execute("SELECT id,policy_reference FROM demo_policies WHERE application_id=?", (application_id,)).fetchone()
        if existing:
            raise HTTPException(status_code=409, detail="A demonstration policy has already been issued for this application")
        row = conn.execute(
            """SELECT a.*,f.full_name,f.phone,f.address AS farmer_address,
                      ip.provider_id,p.name AS provider_name,p.is_fictional,
                      pay.id AS successful_payment_id,pay.payment_reference AS successful_payment_reference,
                      pay.amount AS successful_payment_amount,pay.confirmed_at AS successful_payment_at
               FROM applications a JOIN farmers f ON f.id=a.farmer_id
               LEFT JOIN insurance_products ip ON ip.id=a.insurance_product_id
               LEFT JOIN insurance_providers p ON p.id=ip.provider_id
               LEFT JOIN demo_payment_records pay ON pay.application_id=a.id AND pay.status='SUCCESS'
               WHERE a.id=?""",
            (application_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Application not found")
        if row["workflow_status"] != "PAID_AWAITING_ISSUANCE":
            raise HTTPException(status_code=409, detail="Only paid applications awaiting issuance are eligible")
        if not row["successful_payment_id"] or row["successful_payment_amount"] != row["approved_farmer_contribution"]:
            raise HTTPException(status_code=409, detail="A matching successful backend demo payment is required")
        if not row["provider_name"] or not row["is_fictional"]:
            raise HTTPException(status_code=409, detail="The configured fictional demo provider is unavailable")
        if row["approved_premium"] is None or row["approved_farmer_contribution"] is None:
            raise HTTPException(status_code=409, detail="An approved quotation is required")

        try:
            term_days = int(os.getenv("BALIBIMA_DEMO_POLICY_TERM_DAYS", "365"))
        except ValueError:
            raise HTTPException(status_code=503, detail="BALIBIMA_DEMO_POLICY_TERM_DAYS must be an integer")
        if term_days < 1 or term_days > 3650:
            raise HTTPException(status_code=503, detail="Demo policy term must be between 1 and 3650 days")
        starts = date.today()
        ends = starts + timedelta(days=term_days - 1)
        policy_ref = f"BALI-DEMO-{uuid.uuid4().hex[:16].upper()}"
        premium_details = json.dumps({
            "quote": json.loads(row["approved_quote_json"] or "{}"),
            "approved_premium": row["approved_premium"],
            "approved_subsidy": row["approved_subsidy"],
            "farmer_contribution": row["approved_farmer_contribution"],
            "currency": "NPR",
            "payment_mode": "DEMO_SIMULATION",
        }, ensure_ascii=False)
        policy = conn.execute(
            """INSERT INTO demo_policies
               (policy_reference,application_id,application_reference,farmer_id,farmer_name,
                farmer_phone,farmer_address,provider_name,crop_name,crop_variety,province,district,
                municipality,ward,location,land_area,area_unit,insured_value,premium,subsidy,
                farmer_contribution,premium_details_json,payment_reference,payment_amount,
                payment_confirmed_at,coverage_start_date,coverage_end_date,policy_status,
                conditions_summary,issued_by)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'ACTIVE_DEMO',?,?)
               RETURNING *""",
            (policy_ref, application_id, row["application_ref"], row["farmer_id"], row["full_name"],
             row["phone"], row["farmer_address"], row["provider_name"], row["crop_name"],
             row["crop_variety"], row["province"], row["district"], row["municipality"], row["ward"],
             row["address"], row["land_area"], row["area_unit"], row["crop_value"],
             row["approved_premium"], row["approved_subsidy"] or 0,
             row["approved_farmer_contribution"], premium_details,
             row["successful_payment_reference"], row["successful_payment_amount"],
             row["successful_payment_at"], starts.isoformat(), ends.isoformat(), CONDITIONS, user["id"]),
        ).fetchone()
        changed = conn.execute(
            "UPDATE applications SET workflow_status='ACTIVE',policy_start_date=?,policy_end_date=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND workflow_status='PAID_AWAITING_ISSUANCE'",
            (starts.isoformat(), ends.isoformat(), application_id),
        )
        if changed.rowcount != 1:
            raise HTTPException(status_code=409, detail="Application state changed during issuance")
        _record_status(conn, application_id, "PAID_AWAITING_ISSUANCE", "ACTIVE", user["id"], policy_ref)
        conn.execute(
            "INSERT INTO demo_policy_events(policy_id,event_type,details,actor_id) VALUES(?,?,?,?)",
            (policy["id"], "ISSUED_DEMO", json.dumps({"policy_reference": policy_ref, "payment_reference": row["successful_payment_reference"]}), user["id"]),
        )
    return {"policy": dict(policy), "document_disclaimer": DISCLAIMER}


@router.get("/mine")
def my_demo_policies(user: dict = Depends(get_current_user)):
    if user.get("role") != "farmer":
        raise HTTPException(status_code=403, detail="Farmer access required")
    with get_connection() as conn:
        _expire_due_policies(conn)
        rows = conn.execute("SELECT * FROM demo_policies WHERE farmer_id=? ORDER BY issued_at DESC", (user["id"],)).fetchall()
    return {"policies": [dict(row) for row in rows]}


@router.get("")
def list_demo_policies(user: dict = Depends(get_current_user)):
    if user.get("role") not in {"admin", "insurance_officer"}:
        raise HTTPException(status_code=403, detail="Insurance staff access required")
    with get_connection() as conn:
        _expire_due_policies(conn)
        rows = conn.execute(
            """SELECT p.*,f.full_name AS current_farmer_name
               FROM demo_policies p JOIN farmers f ON f.id=p.farmer_id ORDER BY p.issued_at DESC"""
        ).fetchall()
    return {"policies": [dict(row) for row in rows]}


@router.get("/{policy_id}")
def get_demo_policy(policy_id: int, user: dict = Depends(get_current_user)):
    with get_connection() as conn:
        _policy(conn, policy_id, user)
        _expire_due_policies(conn)
        return {"policy": _policy(conn, policy_id, user), "document_disclaimer": DISCLAIMER}


@router.get("/{policy_id}/document")
def download_demo_policy(policy_id: int, user: dict = Depends(get_current_user)):
    with get_connection() as conn:
        _policy(conn, policy_id, user)
        _expire_due_policies(conn)
        policy = _policy(conn, policy_id, user)
    buffer = _make_pdf(policy)
    safe_ref = "".join(char for char in policy["policy_reference"] if char.isalnum() or char in "-")
    return StreamingResponse(buffer, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{safe_ref}.pdf"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    })


@router.post("/{policy_id}/cancel")
def cancel_demo_policy(policy_id: int, payload: PolicyCancellation, user: dict = Depends(get_current_user)):
    _officer(user)
    reason = payload.reason.strip()
    if not reason:
        raise HTTPException(status_code=422, detail="A cancellation reason is required")
    with get_connection() as conn:
        policy = conn.execute("SELECT * FROM demo_policies WHERE id=?", (policy_id,)).fetchone()
        if not policy:
            raise HTTPException(status_code=404, detail="Demonstration policy not found")
        if policy["policy_status"] != "ACTIVE_DEMO":
            raise HTTPException(status_code=409, detail="Only active demonstration policies may be cancelled")
        conn.execute("UPDATE demo_policies SET policy_status='CANCELLED_DEMO',cancelled_at=CURRENT_TIMESTAMP,cancellation_reason=? WHERE id=?", (reason, policy_id))
        app = conn.execute("SELECT workflow_status FROM applications WHERE id=?", (policy["application_id"],)).fetchone()
        if app and app["workflow_status"] == "ACTIVE":
            conn.execute("UPDATE applications SET workflow_status='EXPIRED',updated_at=CURRENT_TIMESTAMP WHERE id=?", (policy["application_id"],))
            _record_status(conn, policy["application_id"], "ACTIVE", "EXPIRED", user["id"], f"Demo policy cancelled: {reason}")
        conn.execute("INSERT INTO demo_policy_events(policy_id,event_type,details,actor_id) VALUES(?,?,?,?)", (policy_id, "CANCELLED_DEMO", reason, user["id"]))
        updated = dict(conn.execute("SELECT * FROM demo_policies WHERE id=?", (policy_id,)).fetchone())
    return {"policy": updated}


def _make_pdf(policy: dict) -> io.BytesIO:
    font_name = "Helvetica"
    font_path = os.getenv("BALIBIMA_POLICY_FONT", "").strip()
    if font_path:
        if not Path(font_path).is_file():
            raise HTTPException(status_code=503, detail="Configured BALIBIMA_POLICY_FONT file does not exist")
        try:
            pdfmetrics.registerFont(TTFont("BalibimaUnicode", font_path))
            font_name = "BalibimaUnicode"
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Could not load BALIBIMA_POLICY_FONT: {exc}")

    def printable(value):
        text = str(value if value is not None else "—")
        if font_name == "Helvetica":
            text = text.encode("cp1252", "replace").decode("cp1252")
        return text

    buffer = io.BytesIO()
    page_w, page_h = A4
    pdf = canvas.Canvas(buffer, pagesize=A4, pageCompression=1)
    pdf.setTitle(f"Balibima demonstration policy {policy['policy_reference']}")
    pdf.setAuthor("Balibima demonstration system")

    page_number = 0

    def watermark():
        nonlocal page_number
        page_number += 1
        pdf.saveState()
        pdf.setFillColorRGB(.96, .85, .84)
        pdf.setFont("Helvetica-Bold", 29)
        pdf.translate(page_w / 2, page_h / 2)
        pdf.rotate(35)
        pdf.drawCentredString(0, 0, "DEMONSTRATION ONLY")
        pdf.setStrokeColorRGB(.14, .36, .23)
        pdf.setLineWidth(1)
        pdf.rect(34, 34, page_w - 68, page_h - 68)
        pdf.setFillColorRGB(.14, .36, .23)
        pdf.setFont("Helvetica", 8)
        pdf.drawCentredString(page_w / 2, 22, f"{DISCLAIMER} · Page {page_number}")
        pdf.restoreState()

    y = page_h - 64
    watermark()
    pdf.setFillColorRGB(.12, .31, .20)
    pdf.setFont("Helvetica-Bold", 24)
    pdf.drawCentredString(page_w / 2, y, "BALIBIMA")
    y -= 27
    pdf.setFont("Helvetica-Bold", 13)
    pdf.drawCentredString(page_w / 2, y, "CROP INSURANCE — DEMONSTRATION POLICY")
    y -= 29
    pdf.setFillColorRGB(.70, .12, .10)
    pdf.setFont("Helvetica-Bold", 12)
    pdf.drawCentredString(page_w / 2, y, DISCLAIMER)
    y -= 30
    pdf.setFillColorRGB(.12, .18, .14)

    def add_section(title, values):
        nonlocal y
        if y < 110:
            pdf.showPage()
            y = page_h - 62
            watermark()
        pdf.setFillColorRGB(.13, .36, .22)
        pdf.setFont("Helvetica-Bold", 12)
        pdf.drawString(54, y, title)
        y -= 15
        pdf.setFillColorRGB(.12, .18, .14)
        pdf.setFont(font_name, 9.5)
        for label, value in values:
            text = printable(f"{label}: {value}")
            lines = simpleSplit(text, font_name, 9.5, page_w - 108)
            for line in lines or [""]:
                if y < 85:
                    pdf.showPage()
                    y = page_h - 62
                    watermark()
                    pdf.setFont(font_name, 9.5)
                pdf.drawString(58, y, line)
                y -= 14
        y -= 10

    premium = {}
    try:
        premium = json.loads(policy.get("premium_details_json") or "{}")
    except Exception:
        pass
    add_section("POLICY AND FARMER", [
        ("Policy reference", policy["policy_reference"]),
        ("Application reference", policy["application_reference"]),
        ("Farmer name", policy["farmer_name"]), ("Farmer ID", policy["farmer_id"]),
        ("Phone", policy["farmer_phone"]), ("Address", policy["farmer_address"]),
        ("Provider", policy["provider_name"] + " (fictional demonstration provider)"),
        ("Policy status", policy["policy_status"].replace("_", " ")),
        ("Issued at", policy["issued_at"]),
    ])
    add_section("CROP AND LAND", [
        ("Crop", policy["crop_name"]), ("Variety", policy["crop_variety"] or "Not specified"),
        ("Province / district", f"{policy['province'] or '—'} / {policy['district'] or '—'}"),
        ("Municipality / ward", f"{policy['municipality'] or '—'} / {policy['ward'] or '—'}"),
        ("Farm location", policy["location"]),
        ("Land area", f"{policy['land_area']} {policy['area_unit']}"),
        ("Insured value", f"NPR {policy['insured_value']:,.2f}"),
    ])
    add_section("PREMIUM AND PAYMENT", [
        ("Final premium", f"NPR {policy['premium']:,.2f}"),
        ("Approved subsidy", f"NPR {policy['subsidy']:,.2f}"),
        ("Farmer contribution", f"NPR {policy['farmer_contribution']:,.2f}"),
        ("Payment mode", "DEMO_SIMULATION — no money transferred"),
        ("Payment reference", policy["payment_reference"]),
        ("Demo payment amount", f"NPR {policy['payment_amount']:,.2f}"),
        ("Payment confirmed at", policy["payment_confirmed_at"]),
    ])
    add_section("DEMONSTRATION COVERAGE DATES", [
        ("Start date", policy["coverage_start_date"]),
        ("End date", policy["coverage_end_date"]),
    ])
    add_section("CONDITIONS SUMMARY", [("Important", CONDITIONS)])
    pdf.save()
    buffer.seek(0)
    return buffer
