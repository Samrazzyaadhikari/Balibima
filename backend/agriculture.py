"""Parcel review, field inspections, subsidy estimates and seed bill OCR."""
from __future__ import annotations

import hashlib
import json
import os
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field

from .auth.security import get_current_user
from .database import get_connection
from .private_documents import (
    PRIVATE_DIR, MAX_UPLOAD_BYTES, SIGNATURES,
    store_private_document, get_private_document,
)
from .subsidies import calculate_subsidy_rule

router = APIRouter(prefix="/agriculture", tags=["Agricultural verification"])
MAX_UPLOAD = MAX_UPLOAD_BYTES
MIME_SIGNATURES = SIGNATURES


class ParcelReview(BaseModel):
    status: str = Field(pattern="^(pending|under_review|verified|rejected|additional_documents_required)$")
    reason: str | None = Field(default=None, max_length=1000)


class Availability(BaseModel):
    starts_at: datetime
    ends_at: datetime


class InspectionRequest(BaseModel):
    application_id: int = Field(gt=0)
    starts_at: datetime
    ends_at: datetime
    inspector_id: int | None = Field(default=None, gt=0)


class InspectionDecision(BaseModel):
    agree: bool
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    reason: str | None = Field(default=None, max_length=1000)


class InspectionReport(BaseModel):
    gps_lat: float | None = Field(default=None, ge=-90, le=90)
    gps_lng: float | None = Field(default=None, ge=-180, le=180)
    crop_condition: str = Field(min_length=2, max_length=1000)
    affected_area: float | None = Field(default=None, ge=0)
    observations: str = Field(min_length=2, max_length=5000)
    recommendations: str | None = Field(default=None, max_length=5000)
    photo_ids: list[int] = Field(default_factory=list, max_length=10)


class SubsidyRule(BaseModel):
    program_name: str = Field(min_length=2, max_length=200)
    source_reference: str = Field(min_length=3, max_length=500)
    crop_name: str = "*"
    district: str = "*"
    season: str = "*"
    area_unit: str = Field(default="Ropani", pattern="^(Ropani|Bigha|Katha|Hectare)$")
    rule_type: str = Field(pattern="^(per_area|percentage|fixed)$")
    basis: str = Field(default="insured_value", pattern="^(insured_value|premium)$")
    rate: float = Field(ge=0)
    cap: float | None = Field(default=None, ge=0)
    minimum_area: float = Field(default=0, ge=0)
    starts_on: date
    ends_on: date | None = None
    is_active: bool = True


class SubsidyRuleUpdate(BaseModel):
    program_name: str | None = Field(default=None, min_length=2, max_length=200)
    source_reference: str | None = Field(default=None, min_length=3, max_length=500)
    crop_name: str | None = Field(default=None, max_length=100)
    district: str | None = Field(default=None, max_length=100)
    season: str | None = Field(default=None, max_length=80)
    area_unit: str | None = Field(default=None, pattern="^(Ropani|Bigha|Katha|Hectare)$")
    rule_type: str | None = Field(default=None, pattern="^(per_area|percentage|fixed)$")
    basis: str | None = Field(default=None, pattern="^(insured_value|premium)$")
    rate: float | None = Field(default=None, ge=0)
    cap: float | None = Field(default=None, ge=0)
    minimum_area: float | None = Field(default=None, ge=0)
    starts_on: date | None = None
    ends_on: date | None = None
    is_active: bool | None = None


class BillCorrection(BaseModel):
    supplier: str | None = Field(default=None, max_length=200)
    invoice_number: str | None = Field(default=None, max_length=100)
    purchase_date: date | None = None
    seed_variety: str | None = Field(default=None, max_length=200)
    quantity: float | None = Field(default=None, ge=0)
    unit_price: float | None = Field(default=None, ge=0)
    price: float | None = Field(default=None, ge=0)
    batch_number: str | None = Field(default=None, max_length=100)


class BillReview(BaseModel):
    status: str = Field(pattern="^(review_required|verified_against_available_records|suspicious|unable_to_verify)$")
    reason: str = Field(min_length=3, max_length=1000)


def _staff(user: dict) -> None:
    if user["role"] not in {"admin", "insurance_officer"}:
        raise HTTPException(status_code=403, detail="Insurance staff access required")


def _inspector(user: dict) -> None:
    if user["role"] not in {"admin", "inspector"}:
        raise HTTPException(status_code=403, detail="Inspector access required")


def _time_range(start: datetime, end: datetime) -> tuple[str, str]:
    if end <= start:
        raise HTTPException(status_code=422, detail="End time must be after start time")
    start = start.replace(tzinfo=timezone.utc) if start.tzinfo is None else start.astimezone(timezone.utc)
    end = end.replace(tzinfo=timezone.utc) if end.tzinfo is None else end.astimezone(timezone.utc)
    return start.isoformat(), end.isoformat()


def _ensure_no_conflict(conn, inspector_id: int, start: str, end: str, except_id: int | None = None) -> None:
    candidate_start, candidate_end = datetime.fromisoformat(start), datetime.fromisoformat(end)
    rows = conn.execute("SELECT id,starts_at,ends_at FROM inspections WHERE inspector_id=? AND status IN ('pending_farmer','pending_inspector','confirmed')", (inspector_id,)).fetchall()
    for row in rows:
        if row["id"] == except_id:
            continue
        other_start, other_end = datetime.fromisoformat(row["starts_at"]), datetime.fromisoformat(row["ends_at"])
        if candidate_start < other_end and other_start < candidate_end:
            raise HTTPException(status_code=409, detail="Inspector already has an overlapping appointment")


def _notify(conn, user_id: int | None, kind: str, entity_id: int, title: str, body: str) -> None:
    if user_id:
        conn.execute("INSERT OR IGNORE INTO user_notifications(user_id,kind,entity_id,title,body) VALUES(?,?,?,?,?)", (user_id, kind, entity_id, title, body))


@router.post("/documents", status_code=201)
async def upload_document(
    kind: str = Form(..., pattern="^(land|seed_bill|inspection)$"),
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
):
    if user["role"] != "farmer" and not (user["role"] == "inspector" and kind == "inspection"):
        raise HTTPException(status_code=403, detail="This account cannot upload this document")
    content = await file.read(MAX_UPLOAD + 1)
    result = store_private_document(
        content=content, filename=file.filename, media_type=file.content_type,
        farmer_id=user["id"], category=kind,
    )
    result["kind"] = kind
    return result


@router.get("/documents/{document_id}")
def get_document(document_id: int, user: dict = Depends(get_current_user)):
    from fastapi.responses import FileResponse
    row, path = get_private_document(document_id, user)
    return FileResponse(path, media_type=row["media_type"], headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline"})


@router.get("/parcels")
def list_parcels(status: str | None = Query(default=None), q: str | None = Query(default=None), user: dict = Depends(get_current_user)):
    _staff(user)
    clauses, params = [], []
    if status:
        clauses.append("a.land_verification_status=?"); params.append(status)
    if q:
        clauses.append("(f.full_name LIKE ? OR a.kitta_number LIKE ? OR a.district LIKE ? OR a.crop_name LIKE ?)")
        params.extend([f"%{q}%"] * 4)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    with get_connection() as conn:
        rows = conn.execute("SELECT a.id,a.farmer_id,f.full_name,a.crop_name,a.land_area,a.area_unit,a.district,a.municipality,a.ward,a.kitta_number,a.ownership_type,a.land_verification_status,a.land_verification_reason,a.address FROM applications a JOIN farmers f ON f.id=a.farmer_id" + where + " ORDER BY a.id DESC", params).fetchall()
        result = []
        for row in rows:
            item = dict(row)
            item["document_count"] = conn.execute("SELECT COUNT(*) FROM private_documents WHERE application_id=? AND kind='land'", (row["id"],)).fetchone()[0]
            result.append(item)
    return {"parcels": result}


@router.get("/applications/{application_id}/documents")
def list_land_documents(application_id: int, user: dict = Depends(get_current_user)):
    with get_connection() as conn:
        app = conn.execute("SELECT farmer_id FROM applications WHERE id=?", (application_id,)).fetchone()
        if not app:
            raise HTTPException(status_code=404, detail="Application not found")
        if app["farmer_id"] != user["id"]:
            _staff(user)
        rows = conn.execute("SELECT id,original_name,media_type,created_at FROM private_documents WHERE application_id=? AND kind='land' ORDER BY id", (application_id,)).fetchall()
    return {"documents": [dict(row) for row in rows]}


@router.patch("/parcels/{application_id}")
def review_parcel(application_id: int, data: ParcelReview, user: dict = Depends(get_current_user)):
    _staff(user)
    if data.status in {"rejected", "additional_documents_required"} and not (data.reason or "").strip():
        raise HTTPException(status_code=422, detail="A reason is required for this decision")
    with get_connection() as conn:
        app = conn.execute("SELECT land_verification_status FROM applications WHERE id=?", (application_id,)).fetchone()
        if not app:
            raise HTTPException(status_code=404, detail="Application not found")
        count = conn.execute("SELECT COUNT(*) FROM private_documents WHERE application_id=? AND kind='land'", (application_id,)).fetchone()[0]
        if data.status == "verified" and count == 0:
            raise HTTPException(status_code=409, detail="Land documents are required; a Kitta number alone cannot verify ownership")
        conn.execute("UPDATE applications SET land_verification_status=?,land_verification_reason=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (data.status, data.reason, application_id))
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,reason,actor_id) VALUES('parcel',?,?,?,?)", (application_id, "parcel_review", data.reason, user["id"]))
    return {"application_id": application_id, "status": data.status, "verification_source": "manual_officer_review", "reason": data.reason}


@router.post("/inspections/availability", status_code=201)
def add_availability(data: Availability, user: dict = Depends(get_current_user)):
    _inspector(user)
    start, end = _time_range(data.starts_at, data.ends_at)
    if data.starts_at <= datetime.now(data.starts_at.tzinfo):
        raise HTTPException(status_code=422, detail="Availability must be in the future")
    with get_connection() as conn:
        try:
            cursor = conn.execute("INSERT INTO inspection_availability(inspector_id,starts_at,ends_at) VALUES(?,?,?)", (user["id"], start, end))
        except Exception as exc:
            if "UNIQUE" in str(exc): raise HTTPException(status_code=409, detail="This availability slot already exists")
            raise
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,actor_id) VALUES('availability',?,'slot_offered',?)",(cursor.lastrowid,user["id"]))
    return {"availability_id": cursor.lastrowid, "starts_at": start, "ends_at": end}


@router.get("/inspections/availability")
def list_availability(application_id: int | None = None, user: dict = Depends(get_current_user)):
    if user["role"] not in {"farmer", "admin", "insurance_officer", "inspector"}:
        raise HTTPException(status_code=403, detail="Access denied")
    params: list[object] = []
    if application_id:
        params.append(application_id)
    with get_connection() as conn:
        sql = "SELECT v.*,f.full_name AS inspector_name FROM inspection_availability v JOIN farmers f ON f.id=v.inspector_id WHERE v.is_available=1"
        if application_id:
            sql += " AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.inspector_id=v.inspector_id AND i.starts_at=v.starts_at AND i.status IN ('confirmed','pending_farmer','pending_inspector'))"
        rows = conn.execute(sql + " ORDER BY v.starts_at", params).fetchall()
    now=datetime.now(timezone.utc)
    available=[]
    for row in rows:
        try: starts=datetime.fromisoformat(row["starts_at"])
        except ValueError: continue
        if starts.tzinfo is None: starts=starts.replace(tzinfo=timezone.utc)
        if starts>now: available.append(dict(row))
    return {"slots": available}


@router.post("/inspections", status_code=201)
def request_inspection(data: InspectionRequest, user: dict = Depends(get_current_user)):
    if user["role"] != "farmer": raise HTTPException(status_code=403, detail="Only farmers may request inspections")
    start, end = _time_range(data.starts_at, data.ends_at)
    with get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE")
        app = conn.execute("SELECT farmer_id FROM applications WHERE id=?", (data.application_id,)).fetchone()
        if not app: raise HTTPException(status_code=404, detail="Application not found")
        if app["farmer_id"] != user["id"]: raise HTTPException(status_code=403, detail="Access denied")
        inspector = data.inspector_id
        if inspector:
            slot = conn.execute("SELECT id FROM inspection_availability WHERE inspector_id=? AND starts_at=? AND ends_at=? AND is_available=1", (inspector,start,end)).fetchone()
            if not slot: raise HTTPException(status_code=409, detail="Inspector has not offered this slot")
            _ensure_no_conflict(conn, inspector, start, end)
        cursor = conn.execute("INSERT INTO inspections(application_id,farmer_id,inspector_id,starts_at,ends_at,status,farmer_agreed) VALUES(?,?,?,?,?,'pending_inspector',1)", (data.application_id,user["id"],inspector,start,end))
        if inspector:
            conn.execute("UPDATE inspection_availability SET is_available=0 WHERE inspector_id=? AND starts_at=? AND ends_at=?", (inspector,start,end))
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,actor_id) VALUES('inspection',?,'appointment_requested',?)",(cursor.lastrowid,user["id"]))
        if inspector:
            _notify(conn, inspector, "inspection_request", cursor.lastrowid, "Inspection request", "A farmer requested this field visit time. Review and agree.")
        else:
            for inspector_row in conn.execute("SELECT id FROM farmers WHERE role='inspector' AND is_active=1"):
                _notify(conn, inspector_row["id"], "inspection_request", cursor.lastrowid, "Inspection request", "A farmer requested a field visit. Offer an available time slot.")
    return {"inspection_id": cursor.lastrowid, "status": "pending_inspector", "message": "Waiting for inspector agreement"}


@router.get("/inspections")
def list_inspections(user: dict = Depends(get_current_user)):
    with get_connection() as conn:
        if user["role"] == "farmer":
            rows=conn.execute("SELECT i.*,a.crop_name,f.full_name AS farmer_name,x.full_name AS inspector_name FROM inspections i JOIN applications a ON a.id=i.application_id JOIN farmers f ON f.id=i.farmer_id LEFT JOIN farmers x ON x.id=i.inspector_id WHERE i.farmer_id=? ORDER BY i.starts_at",(user["id"],)).fetchall()
        elif user["role"] == "inspector":
            rows=conn.execute("SELECT i.*,a.crop_name,f.full_name AS farmer_name,x.full_name AS inspector_name FROM inspections i JOIN applications a ON a.id=i.application_id JOIN farmers f ON f.id=i.farmer_id LEFT JOIN farmers x ON x.id=i.inspector_id WHERE i.inspector_id=? OR (i.inspector_id IS NULL AND i.status='pending_inspector') ORDER BY i.starts_at",(user["id"],)).fetchall()
        else:
            _staff(user); rows=conn.execute("SELECT i.*,a.crop_name,f.full_name AS farmer_name,x.full_name AS inspector_name FROM inspections i JOIN applications a ON a.id=i.application_id JOIN farmers f ON f.id=i.farmer_id LEFT JOIN farmers x ON x.id=i.inspector_id ORDER BY i.starts_at").fetchall()
    return {"inspections":[dict(row) for row in rows]}


@router.patch("/inspections/{inspection_id}/agreement")
def decide_inspection(inspection_id: int, data: InspectionDecision, user: dict = Depends(get_current_user)):
    with get_connection() as conn:
        row=conn.execute("SELECT * FROM inspections WHERE id=?",(inspection_id,)).fetchone()
        if not row: raise HTTPException(status_code=404,detail="Inspection not found")
        inspector_side = user["role"] in {"inspector","admin"} and (user["role"] == "admin" or row["inspector_id"] in (None,user["id"]))
        farmer_side = user["role"] == "farmer" and row["farmer_id"] == user["id"]
        if not inspector_side and not farmer_side: raise HTTPException(status_code=403,detail="Access denied")
        if not data.agree:
            conn.execute("UPDATE inspections SET status='reschedule_requested',updated_at=CURRENT_TIMESTAMP WHERE id=?",(inspection_id,))
            if row["inspector_id"]:
                conn.execute("UPDATE inspection_availability SET is_available=1 WHERE inspector_id=? AND starts_at=? AND ends_at=?",(row["inspector_id"],row["starts_at"],row["ends_at"]))
            conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,reason,actor_id) VALUES('inspection',?,?,?,?)",(inspection_id,"reschedule_or_decline",data.reason,user["id"]))
            _notify(conn, row["farmer_id"] if inspector_side else row["inspector_id"], "inspection_reschedule", inspection_id, "Reschedule requested", data.reason or "The other participant requested a different time.")
            return {"inspection_id":inspection_id,"status":"reschedule_requested"}
        if inspector_side:
            if row["inspector_id"] is None: raise HTTPException(status_code=422,detail="Choose an inspector and offered slot before agreeing")
            slot=conn.execute("SELECT 1 FROM inspection_availability WHERE inspector_id=? AND starts_at=? AND ends_at=?",(row["inspector_id"],row["starts_at"],row["ends_at"])).fetchone()
            if not slot: raise HTTPException(status_code=409,detail="Slot is no longer available")
            if row["farmer_agreed"]:
                _ensure_no_conflict(conn,row["inspector_id"],row["starts_at"],row["ends_at"],inspection_id)
            conn.execute("UPDATE inspections SET inspector_agreed=1,status=CASE WHEN farmer_agreed=1 THEN 'confirmed' ELSE 'pending_farmer' END,updated_at=CURRENT_TIMESTAMP WHERE id=?",(inspection_id,))
        else:
            if row["inspector_id"] and row["inspector_agreed"]:
                _ensure_no_conflict(conn,row["inspector_id"],row["starts_at"],row["ends_at"],inspection_id)
            conn.execute("UPDATE inspections SET farmer_agreed=1,status=CASE WHEN inspector_agreed=1 THEN 'confirmed' ELSE 'pending_inspector' END,updated_at=CURRENT_TIMESTAMP WHERE id=?",(inspection_id,))
        current=conn.execute("SELECT status FROM inspections WHERE id=?",(inspection_id,)).fetchone()[0]
        if current == "confirmed":
            conflict=conn.execute("SELECT COUNT(*) FROM inspections WHERE id<>? AND inspector_id=? AND starts_at=? AND status='confirmed'",(inspection_id,row["inspector_id"],row["starts_at"])).fetchone()[0]
            if conflict: raise HTTPException(status_code=409,detail="Inspector already has a confirmed booking at this time")
            conn.execute("UPDATE inspection_availability SET is_available=0 WHERE inspector_id=? AND starts_at=? AND ends_at=?",(row["inspector_id"],row["starts_at"],row["ends_at"]))
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,actor_id) VALUES('inspection',?,?,?)",(inspection_id,"appointment_agreed",user["id"]))
        _notify(conn, row["farmer_id"] if inspector_side else row["inspector_id"], "inspection_agreement", inspection_id, "Field visit agreement updated", f"Appointment status: {current.replace('_',' ')}.")
    return {"inspection_id":inspection_id,"status":current}


@router.patch("/inspections/{inspection_id}/assign")
def assign_inspection(inspection_id: int, data: Availability, user: dict = Depends(get_current_user)):
    _inspector(user)
    start,end=_time_range(data.starts_at,data.ends_at)
    with get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row=conn.execute("SELECT status FROM inspections WHERE id=?",(inspection_id,)).fetchone()
        if not row: raise HTTPException(status_code=404,detail="Inspection not found")
        if row["status"] not in {"pending_inspector","reschedule_requested"}: raise HTTPException(status_code=409,detail="Appointment cannot be assigned in its current state")
        existing=conn.execute("SELECT inspector_id FROM inspections WHERE id=?",(inspection_id,)).fetchone()[0]
        if existing is not None and existing != user["id"]: raise HTTPException(status_code=403,detail="This request was assigned to another inspector")
        if not conn.execute("SELECT 1 FROM inspection_availability WHERE inspector_id=? AND starts_at=? AND ends_at=? AND is_available=1",(user["id"],start,end)).fetchone(): raise HTTPException(status_code=409,detail="Offer this slot as available before assigning it")
        _ensure_no_conflict(conn,user["id"],start,end,inspection_id)
        conn.execute("UPDATE inspections SET inspector_id=?,starts_at=?,ends_at=?,status='pending_farmer',inspector_agreed=1,farmer_agreed=0,updated_at=CURRENT_TIMESTAMP WHERE id=?",(user["id"],start,end,inspection_id))
        conn.execute("UPDATE inspection_availability SET is_available=0 WHERE inspector_id=? AND starts_at=? AND ends_at=?",(user["id"],start,end))
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,actor_id) VALUES('inspection',?,'inspector_proposed_slot',?)",(inspection_id,user["id"]))
        _notify(conn, row["farmer_id"], "inspection_proposal", inspection_id, "Field visit time proposed", "Review the proposed field visit time and agree or request a reschedule.")
    return {"inspection_id":inspection_id,"status":"pending_farmer","starts_at":start,"ends_at":end}


@router.patch("/inspections/{inspection_id}/cancel")
def cancel_inspection(inspection_id:int,reason:str=Query(min_length=3,max_length=1000),user:dict=Depends(get_current_user)):
    with get_connection() as conn:
        row=conn.execute("SELECT farmer_id,inspector_id,starts_at,ends_at,status FROM inspections WHERE id=?",(inspection_id,)).fetchone()
        if not row: raise HTTPException(status_code=404,detail="Inspection not found")
        allowed=user["role"]=="admin" or user["id"]==row["farmer_id"] or (user["role"]=="inspector" and user["id"]==row["inspector_id"])
        if not allowed: raise HTTPException(status_code=403,detail="Access denied")
        if row["status"] in {"cancelled","completed"}: raise HTTPException(status_code=409,detail="Appointment can no longer be cancelled")
        conn.execute("UPDATE inspections SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=?",(inspection_id,))
        if row["inspector_id"]:
            conn.execute("UPDATE inspection_availability SET is_available=1 WHERE inspector_id=? AND starts_at=? AND ends_at=?",(row["inspector_id"],row["starts_at"],row["ends_at"]))
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,reason,actor_id) VALUES('inspection',?,'appointment_cancelled',?,?)",(inspection_id,reason,user["id"]))
        _notify(conn, row["inspector_id"] if user["id"]==row["farmer_id"] else row["farmer_id"], "inspection_cancelled", inspection_id, "Field visit cancelled", reason)
    return {"inspection_id":inspection_id,"status":"cancelled"}


@router.post("/inspections/{inspection_id}/report")
def inspection_report(inspection_id: int, data: InspectionReport, user: dict = Depends(get_current_user)):
    _inspector(user)
    with get_connection() as conn:
        row=conn.execute("SELECT inspector_id,status FROM inspections WHERE id=?",(inspection_id,)).fetchone()
        if not row: raise HTTPException(status_code=404,detail="Inspection not found")
        if user["role"] != "admin" and row["inspector_id"] != user["id"]: raise HTTPException(status_code=403,detail="Access denied")
        if row["status"] != "confirmed": raise HTTPException(status_code=409,detail="Only mutually confirmed visits can be reported")
        for doc_id in data.photo_ids:
            doc=conn.execute("SELECT id FROM private_documents WHERE id=? AND farmer_id=? AND kind='inspection'",(doc_id,user["id"])).fetchone()
            if not doc: raise HTTPException(status_code=422,detail="Inspection photo is missing or not owned by this inspector")
        conn.execute("UPDATE inspections SET gps_lat=?,gps_lng=?,crop_condition=?,affected_area=?,observations=?,recommendations=?,status='completed',updated_at=CURRENT_TIMESTAMP WHERE id=?",(data.gps_lat,data.gps_lng,data.crop_condition,data.affected_area,data.observations,data.recommendations,inspection_id))
        conn.executemany("INSERT INTO inspection_photos(inspection_id,document_id) VALUES(?,?)",[(inspection_id,d) for d in data.photo_ids])
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,actor_id) VALUES('inspection',?,?,?)",(inspection_id,"inspection_reported",user["id"]))
        farmer_id=conn.execute("SELECT farmer_id FROM inspections WHERE id=?",(inspection_id,)).fetchone()[0]
        _notify(conn,farmer_id,"inspection_report",inspection_id,"Field inspection report ready","An inspector recorded a field report for your application.")
    return {"inspection_id":inspection_id,"status":"completed"}


@router.get("/notifications")
def list_notifications(user: dict = Depends(get_current_user)):
    now=datetime.now(timezone.utc)
    with get_connection() as conn:
        for row in conn.execute("SELECT id,starts_at,farmer_id,inspector_id FROM inspections WHERE status='confirmed'"):
            try: start=datetime.fromisoformat(row["starts_at"])
            except ValueError: continue
            if start.tzinfo is None: start=start.replace(tzinfo=timezone.utc)
            if now < start <= now+timedelta(hours=24):
                for target in {row["farmer_id"],row["inspector_id"]}:
                    _notify(conn,target,"inspection_reminder",row["id"],"Field visit reminder","Your mutually confirmed field visit is scheduled within 24 hours.")
        rows=conn.execute("SELECT id,kind,entity_id,title,body,read_at,created_at FROM user_notifications WHERE user_id=? ORDER BY id DESC LIMIT 100",(user["id"],)).fetchall()
    return {"notifications":[dict(row) for row in rows]}


@router.patch("/notifications/{notification_id}/read")
def read_notification(notification_id:int,user:dict=Depends(get_current_user)):
    with get_connection() as conn:
        cursor=conn.execute("UPDATE user_notifications SET read_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?",(notification_id,user["id"]))
        if cursor.rowcount==0: raise HTTPException(status_code=404,detail="Notification not found")
    return {"notification_id":notification_id,"read":True}


@router.get("/subsidies/rules")
def list_subsidy_rules(user: dict = Depends(get_current_user)):
    with get_connection() as conn:
        rows=conn.execute("SELECT * FROM subsidy_rules WHERE is_active=1 AND starts_on<=date('now') AND (ends_on IS NULL OR ends_on>=date('now')) ORDER BY program_name,crop_name,district").fetchall()
    return {"rules":[dict(row) for row in rows]}


@router.post("/subsidies/rules",status_code=201)
def create_subsidy_rule(data: SubsidyRule,user: dict = Depends(get_current_user)):
    if user["role"] != "admin": raise HTTPException(status_code=403,detail="Administrator access required to configure subsidy rules")
    if data.ends_on and data.ends_on < data.starts_on: raise HTTPException(status_code=422,detail="End date must be on or after start date")
    with get_connection() as conn:
        cur=conn.execute("INSERT INTO subsidy_rules(program_name,source_reference,crop_name,district,season,area_unit,rule_type,basis,rate,cap,minimum_area,starts_on,ends_on,is_active,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",(data.program_name,data.source_reference,data.crop_name,data.district,data.season,data.area_unit,data.rule_type,data.basis,data.rate,data.cap,data.minimum_area,data.starts_on.isoformat(),data.ends_on.isoformat() if data.ends_on else None,int(data.is_active),user["id"]))
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,reason,actor_id) VALUES('subsidy_rule',?,'rule_created',?,?)",(cur.lastrowid,data.source_reference,user["id"]))
    return {"rule_id":cur.lastrowid,"estimate_available":True}


@router.patch("/subsidies/rules/{rule_id}")
def update_subsidy_rule(rule_id:int,data:SubsidyRuleUpdate,user:dict=Depends(get_current_user)):
    if user["role"]!="admin": raise HTTPException(status_code=403,detail="Administrator access required to update subsidy rules")
    changes=data.dict(exclude_unset=True)
    if not changes: raise HTTPException(status_code=422,detail="Provide at least one rule field to update")
    with get_connection() as conn:
        existing=conn.execute("SELECT * FROM subsidy_rules WHERE id=?",(rule_id,)).fetchone()
        if not existing: raise HTTPException(status_code=404,detail="Subsidy rule not found")
        merged={key:changes.get(key,existing[key]) for key in ("starts_on","ends_on")}
        start=merged["starts_on"].isoformat() if isinstance(merged["starts_on"],date) else merged["starts_on"]
        end=merged["ends_on"].isoformat() if isinstance(merged["ends_on"],date) else merged["ends_on"]
        if end and end<start: raise HTTPException(status_code=422,detail="End date must be on or after start date")
        columns=", ".join(f"{key}=?" for key in changes)
        values=[value.isoformat() if isinstance(value,date) else int(value) if isinstance(value,bool) else value for value in changes.values()]
        conn.execute(f"UPDATE subsidy_rules SET {columns} WHERE id=?",[*values,rule_id])
        details=json.dumps({key:{"old":existing[key],"new":str(changes[key]) if isinstance(changes[key],date) else changes[key]} for key in changes},ensure_ascii=False)
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,reason,actor_id) VALUES('subsidy_rule',?,'rule_updated',?,?)",(rule_id,details,user["id"]))
    return {"rule_id":rule_id,"updated_fields":list(changes)}


@router.post("/subsidies/estimate")
def estimate_subsidy(rule_id: int = Query(gt=0), crop: str = Query(min_length=1), district: str = Query(min_length=1), season: str = Query(min_length=1), area: float = Query(gt=0), area_unit: str = Query(default="Ropani",pattern="^(Ropani|Bigha|Katha|Hectare)$"), insured_value: float = Query(default=0,ge=0), user: dict = Depends(get_current_user)):
    with get_connection() as conn:
        rule=conn.execute("SELECT * FROM subsidy_rules WHERE id=? AND is_active=1 AND starts_on<=date('now') AND (ends_on IS NULL OR ends_on>=date('now'))",(rule_id,)).fetchone()
    if not rule: raise HTTPException(status_code=404,detail="No active rule for this estimate")
    estimate=calculate_subsidy_rule(rule,crop=crop,district=district,season=season,area=area,area_unit=area_unit,insured_value=insured_value)
    return {"estimate":estimate["estimate"],"currency":"NPR","label":"Preliminary estimate based on farmer-reported inputs. The system does not independently verify the cited source, parcel, eligibility, or entitlement.","breakdown":{"program":rule["program_name"],"rule_type":estimate["rule_type"],"rate":estimate["rate"],"area_unit":estimate["area_unit"],"base":estimate["base"],"uncapped_amount":estimate["uncapped_estimate"],"cap":estimate["cap"],"effective_from":rule["starts_on"],"effective_to":rule["ends_on"],"source_reference":rule["source_reference"]}}


def _extract_ocr(path: Path, media_type: str) -> str:
    try:
        if media_type == "application/pdf":
            from pypdf import PdfReader
            reader = PdfReader(str(path))
            return "\n".join(page.extract_text() or "" for page in reader.pages[:50])[:20000]
        import pytesseract
        from PIL import Image
        if os.environ.get("TESSERACT_CMD"):
            pytesseract.pytesseract.tesseract_cmd = os.environ["TESSERACT_CMD"]
        language = os.environ.get("BALIBIMA_OCR_LANGUAGE", "eng")
        return pytesseract.image_to_string(Image.open(path), lang=language, timeout=20)[:20000]
    except Exception:
        return ""


def _bill_fields(text: str) -> dict:
    labels = {
        "supplier": r"supplier|seller|dealer|shop(?:\s+name)?",
        "invoice_number": r"invoice(?:\s*(?:no|number|#))?|bill(?:\s*(?:no|number|#))?",
        "purchase_date": r"purchase\s+date|date",
        "seed_variety": r"seed\s+variety|variety|hybrid",
        "quantity": r"quantity|qty|weight",
        "unit_price": r"unit\s+price|price\s+per\s+unit|rate",
        "price": r"total|amount|price",
        "batch_number": r"batch(?:\s*(?:no|number|#))?|lot(?:\s*(?:no|number|#))?",
    }
    values = {}
    for field, label in labels.items():
        match = re.search(rf"(?im)^\s*(?:{label})\s*[:#-]?\s+([^\r\n]+)", text)
        value = match.group(1).strip(" :#-") if match else ""
        if field in {"quantity", "unit_price", "price"}:
            number = re.search(r"\d+(?:[,.]\d+)*", value.replace(",", ""))
            values[field] = float(number.group(0)) if number else None
        elif field == "purchase_date":
            values[field] = value[:40] or None
        else:
            values[field] = value[:200] or None
    return values


@router.post("/seed-bills",status_code=201)
async def upload_seed_bill(application_id: int = Form(...,gt=0), claim_id: int | None = Form(default=None,gt=0), inspection_id: int | None = Form(default=None,gt=0), file: UploadFile = File(...), user: dict = Depends(get_current_user)):
    if user["role"] != "farmer": raise HTTPException(status_code=403,detail="Only farmers can submit seed bills")
    with get_connection() as conn:
        app=conn.execute("SELECT farmer_id,crop_name FROM applications WHERE id=?",(application_id,)).fetchone()
        if not app: raise HTTPException(status_code=404,detail="Application not found")
        if app["farmer_id"] != user["id"]: raise HTTPException(status_code=403,detail="Access denied")
        if claim_id and not conn.execute("SELECT 1 FROM claims WHERE id=? AND application_id=?",(claim_id,application_id)).fetchone(): raise HTTPException(status_code=404,detail="Claim is not linked to this application")
        if inspection_id and not conn.execute("SELECT 1 FROM inspections WHERE id=? AND application_id=? AND farmer_id=? AND status='completed'",(inspection_id,application_id,user["id"])).fetchone(): raise HTTPException(status_code=409,detail="Choose a completed inspection for this land parcel")
    content=await file.read(MAX_UPLOAD+1); mime=file.content_type or ""
    if not content or len(content)>MAX_UPLOAD: raise HTTPException(status_code=413,detail="Bill must be between 1 byte and 10 MB")
    if mime not in MIME_SIGNATURES or not MIME_SIGNATURES[mime](content): raise HTTPException(status_code=415,detail="Bill must be a valid JPEG, PNG, WebP, or PDF")
    PRIVATE_DIR.mkdir(parents=True,exist_ok=True); stored=uuid.uuid4().hex; path=PRIVATE_DIR/stored; path.write_bytes(content)
    ocr=_extract_ocr(path,mime)
    extracted=_bill_fields(ocr)
    # OCR is only a transcription aid. No authenticity or eligibility result is inferred.
    status="review_required" if ocr.strip() else "unable_to_verify"
    digest=hashlib.sha256(content).hexdigest()
    with get_connection() as conn:
        duplicate=conn.execute("SELECT id FROM private_documents WHERE sha256=?",(digest,)).fetchone()
        if extracted["supplier"] and extracted["invoice_number"]:
            invoice_duplicate=conn.execute("SELECT id FROM seed_bills WHERE lower(supplier)=lower(?) AND lower(invoice_number)=lower(?)",(extracted["supplier"],extracted["invoice_number"])).fetchone()
            if invoice_duplicate:
                path.unlink(missing_ok=True)
                raise HTTPException(status_code=409,detail="This supplier invoice was already submitted. The duplicate was not stored as a second bill.")
        doc=conn.execute("INSERT INTO private_documents(farmer_id,application_id,claim_id,kind,original_name,stored_name,media_type,sha256) VALUES(?,?,?,'seed_bill',?,?,?,?)",(user["id"],application_id,claim_id,Path(file.filename or "bill").name[:200],stored,mime,digest)).lastrowid
        arithmetic_issue=(extracted["quantity"] is not None and extracted["unit_price"] is not None and extracted["price"] is not None and abs(extracted["quantity"]*extracted["unit_price"]-extracted["price"])>max(1.0,extracted["price"]*0.02))
        missing=[name for name,key in (("supplier","supplier"),("invoice number","invoice_number"),("purchase date","purchase_date"),("seed variety","seed_variety"),("quantity","quantity"),("price","price")) if not extracted[key]]
        status="suspicious" if duplicate or arithmetic_issue else status
        reason=("Duplicate file or supplier invoice detected" if duplicate else "Quantity × unit price does not match total" if arithmetic_issue else "Missing bill fields: "+", ".join(missing) if missing else None)
        cur=conn.execute("INSERT INTO seed_bills(farmer_id,application_id,claim_id,inspection_id,document_id,ocr_text,status,review_reason,supplier,invoice_number,purchase_date,seed_variety,quantity,unit_price,price,batch_number) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",(user["id"],application_id,claim_id,inspection_id,doc,ocr,status,reason,extracted["supplier"],extracted["invoice_number"],extracted["purchase_date"],extracted["seed_variety"],extracted["quantity"],extracted["unit_price"],extracted["price"],extracted["batch_number"]))
    return {"bill_id":cur.lastrowid,"document_id":doc,"ocr_text":ocr,"extracted_fields":extracted,"status":status,"message":"OCR is a draft transcription only. Correct the fields and have an authorized reviewer check the original document and invoice; OCR does not establish authenticity."}


@router.patch("/seed-bills/{bill_id}")
def correct_seed_bill(bill_id:int,data:BillCorrection,user:dict=Depends(get_current_user)):
    with get_connection() as conn:
        row=conn.execute("SELECT farmer_id FROM seed_bills WHERE id=?",(bill_id,)).fetchone()
        if not row: raise HTTPException(status_code=404,detail="Seed bill not found")
        if row["farmer_id"]!=user["id"]: raise HTTPException(status_code=403,detail="Access denied")
        fields=data.dict(exclude_unset=True)
        if fields:
            setters=", ".join(f"{key}=?" for key in fields)
            bill=conn.execute("SELECT * FROM seed_bills WHERE id=?",(bill_id,)).fetchone()
            merged={key:fields.get(key,bill[key]) for key in ("supplier","invoice_number","purchase_date","seed_variety","quantity","unit_price","price","batch_number")}
            try: conn.execute(f"UPDATE seed_bills SET {setters},status='review_required' WHERE id=?",[*[v.isoformat() if isinstance(v,date) else v for v in fields.values()],bill_id])
            except Exception as exc:
                if "UNIQUE" in str(exc): raise HTTPException(status_code=409,detail="This supplier and invoice number already exist")
                raise
            missing=[key for key in ("supplier","invoice_number","purchase_date","seed_variety","quantity","price") if not merged[key]]
            missing_reason="Missing bill fields: "+", ".join(missing) if missing else None
            conn.execute("UPDATE seed_bills SET review_reason=? WHERE id=?",(missing_reason,bill_id))
            if all(merged[k] is not None for k in ("quantity","unit_price","price")):
                expected=float(merged["quantity"])*float(merged["unit_price"])
                if abs(expected-float(merged["price"])) > max(1.0,float(merged["price"])*0.02):
                    conn.execute("UPDATE seed_bills SET status='suspicious',review_reason='Invoice line arithmetic does not match quantity multiplied by unit price' WHERE id=?",(bill_id,))
            if merged["purchase_date"] and isinstance(merged["purchase_date"],date):
                timeline=conn.execute("SELECT c.damage_date,a.planting_date FROM seed_bills b JOIN applications a ON a.id=b.application_id LEFT JOIN claims c ON c.id=b.claim_id WHERE b.id=?",(bill_id,)).fetchone()
                purchase=merged["purchase_date"].isoformat()
                if purchase>date.today().isoformat() or (timeline and timeline["damage_date"] and purchase>timeline["damage_date"]):
                    conn.execute("UPDATE seed_bills SET status='suspicious',review_reason='Purchase date is later than the reported damage date or is in the future' WHERE id=?",(bill_id,))
            elif merged["purchase_date"]:
                try:
                    purchase=date.fromisoformat(str(merged["purchase_date"])).isoformat()
                    timeline=conn.execute("SELECT c.damage_date FROM seed_bills b LEFT JOIN claims c ON c.id=b.claim_id WHERE b.id=?",(bill_id,)).fetchone()
                    if purchase>date.today().isoformat() or (timeline and timeline["damage_date"] and purchase>timeline["damage_date"]):
                        conn.execute("UPDATE seed_bills SET status='suspicious',review_reason='Purchase date is later than the reported damage date or is in the future' WHERE id=?",(bill_id,))
                except ValueError:
                    conn.execute("UPDATE seed_bills SET status='review_required',review_reason='Purchase date could not be interpreted; manual timeline review required' WHERE id=?",(bill_id,))
    return {"bill_id":bill_id,"status":"review_required","corrected_fields":list(fields)}


@router.get("/seed-bills")
def list_seed_bills(status:str|None=None,q:str|None=None,user:dict=Depends(get_current_user)):
    _staff(user)
    sql="SELECT b.id,b.farmer_id,f.full_name,b.application_id,a.crop_name,b.claim_id,b.inspection_id,b.supplier,b.invoice_number,b.purchase_date,b.seed_variety,b.quantity,b.unit_price,b.price,b.batch_number,b.ocr_text,b.status,b.review_reason,b.document_id,b.created_at FROM seed_bills b JOIN farmers f ON f.id=b.farmer_id JOIN applications a ON a.id=b.application_id"
    clauses=[]; params=[]
    if status: clauses.append("b.status=?");params.append(status)
    if q: clauses.append("(f.full_name LIKE ? OR b.invoice_number LIKE ? OR b.supplier LIKE ? OR a.crop_name LIKE ?)");params.extend([f"%{q}%"]*4)
    if clauses: sql+=" WHERE "+" AND ".join(clauses)
    with get_connection() as conn: rows=conn.execute(sql+" ORDER BY b.id DESC",params).fetchall()
    return {"bills":[dict(r) for r in rows]}


@router.patch("/seed-bills/{bill_id}/review")
def review_seed_bill(bill_id:int,data:BillReview,user:dict=Depends(get_current_user)):
    _staff(user)
    if data.status == "verified_against_available_records":
        raise HTTPException(status_code=409,detail="No authorized supplier records integration is configured. Do not mark this status until a documented source is actually checked.")
    with get_connection() as conn:
        row=conn.execute("SELECT status FROM seed_bills WHERE id=?",(bill_id,)).fetchone()
        if not row: raise HTTPException(status_code=404,detail="Seed bill not found")
        conn.execute("UPDATE seed_bills SET status=?,review_reason=?,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?",(data.status,data.reason,user["id"],bill_id))
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,reason,actor_id) VALUES('seed_bill',?,'bill_review',?,?)",(bill_id,data.reason,user["id"]))
    return {"bill_id":bill_id,"status":data.status,"reason":data.reason,"verification_source":"authorized_human_review; no external supplier registry configured"}


@router.get("/audit")
def list_agriculture_audit(entity_type: str | None = None, entity_id: int | None = Query(default=None,gt=0), user: dict = Depends(get_current_user)):
    _staff(user)
    clauses=[]; params=[]
    if entity_type: clauses.append("l.entity_type=?"); params.append(entity_type)
    if entity_id is not None: clauses.append("l.entity_id=?"); params.append(entity_id)
    where=" WHERE "+" AND ".join(clauses) if clauses else ""
    with get_connection() as conn:
        rows=conn.execute("SELECT l.*,f.full_name AS actor_name FROM agriculture_audit_log l JOIN farmers f ON f.id=l.actor_id"+where+" ORDER BY l.id DESC LIMIT 200",params).fetchall()
    return {"events":[dict(row) for row in rows]}

