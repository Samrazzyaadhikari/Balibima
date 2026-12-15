"""Drafts, quotes, private application documents, and application workflow."""
from __future__ import annotations

import json
import uuid
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..auth.security import get_current_user
from ..database import get_connection
from ..private_documents import PRIVATE_DIR, get_private_document, store_private_document
from ..subsidies import calculate_subsidy_rule
from .schemas import InsuranceApplication

router = APIRouter(prefix="/applications", tags=["Application engine"])

WORKFLOW_STATES = {
    "DRAFT", "SUBMITTED", "UNDER_REVIEW", "APPROVED_AWAITING_PAYMENT",
    "PAYMENT_PROCESSING", "PAID_AWAITING_ISSUANCE", "ACTIVE",
    "ADDITIONAL_INFORMATION_REQUIRED", "REJECTED", "EXPIRED",
}
TRANSITIONS = {
    "SUBMITTED": {"UNDER_REVIEW", "ADDITIONAL_INFORMATION_REQUIRED", "REJECTED", "EXPIRED"},
    "UNDER_REVIEW": {"APPROVED_AWAITING_PAYMENT", "ADDITIONAL_INFORMATION_REQUIRED", "REJECTED", "EXPIRED"},
    "APPROVED_AWAITING_PAYMENT": {"PAYMENT_PROCESSING", "EXPIRED"},
    "PAYMENT_PROCESSING": {"PAID_AWAITING_ISSUANCE", "EXPIRED"},
    "PAID_AWAITING_ISSUANCE": {"ACTIVE", "EXPIRED"},
    "ADDITIONAL_INFORMATION_REQUIRED": {"REJECTED", "EXPIRED"},
    "ACTIVE": set(), "REJECTED": set(), "EXPIRED": set(),
}
LEGACY_STATUS = {
    "SUBMITTED": "pending", "UNDER_REVIEW": "under_review",
    "APPROVED_AWAITING_PAYMENT": "approved", "PAYMENT_PROCESSING": "approved",
    "PAID_AWAITING_ISSUANCE": "approved", "ACTIVE": "approved",
    "ADDITIONAL_INFORMATION_REQUIRED": "under_review",
    "REJECTED": "rejected", "EXPIRED": "rejected",
}
PROVIDER_NAME = "Balibima Demo Insurance Partner"
PROVIDER_NOTE = "Fictional demonstration provider; not a licensed insurer."
AREA_UNITS = {"Ropani", "Bigha", "Katha", "Hectare"}


class DraftData(BaseModel):
    current_step: int | None = Field(default=None, ge=1, le=6)
    legal_name: str | None = Field(default=None, min_length=2, max_length=150)
    province: str | None = Field(default=None, min_length=2, max_length=100)
    crop_name: str | None = Field(default=None, min_length=2, max_length=100)
    crop_variety: str | None = Field(default=None, max_length=100)
    farming_type: str | None = Field(default=None, min_length=2, max_length=100)
    land_area: float | None = Field(default=None, gt=0, le=1000000)
    area_unit: str | None = Field(default=None, pattern="^(Ropani|Bigha|Katha|Hectare)$")
    address: str | None = Field(default=None, min_length=2, max_length=200)
    planting_date: str | None = Field(default=None, max_length=10)
    harvest_date: str | None = Field(default=None, max_length=10)
    crop_value: float | None = Field(default=None, ge=0, le=100000000000)
    notes: str | None = Field(default=None, max_length=5000)
    district: str | None = Field(default=None, min_length=2, max_length=100)
    municipality: str | None = Field(default=None, min_length=2, max_length=120)
    ward: str | None = Field(default=None, min_length=1, max_length=20)
    kitta_number: str | None = Field(default=None, min_length=1, max_length=100)
    ownership_type: str | None = Field(default=None, pattern="^(owned|leased|rented|family)$")
    season: str | None = Field(default=None, min_length=2, max_length=80)
    insurance_product_id: int | None = Field(default=None, gt=0)
    land_geometry: dict | list | None = None


class QuoteRequest(BaseModel):
    insurance_product_id: int = Field(gt=0)
    crop_name: str = Field(min_length=2, max_length=100)
    land_area: float = Field(gt=0, le=1000000)
    area_unit: str = Field(pattern="^(Ropani|Bigha|Katha|Hectare)$")
    crop_value: float = Field(ge=0, le=100000000000)
    district: str = Field(min_length=2, max_length=100)
    season: str = Field(min_length=2, max_length=80)


class ProductCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    crop_name: str = Field(min_length=2, max_length=100)
    premium_type: str = Field(pattern="^(percentage|per_area|fixed)$")
    rate: float = Field(ge=0, le=1000000000)
    area_unit: str = Field(default="Ropani", pattern="^(Ropani|Bigha|Katha|Hectare)$")
    cap: float | None = Field(default=None, ge=0, le=100000000000)
    subsidy_rule_id: int | None = Field(default=None, gt=0)
    starts_on: date
    ends_on: date | None = None
    is_active: bool = True


class ProductUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    crop_name: str | None = Field(default=None, min_length=2, max_length=100)
    premium_type: str | None = Field(default=None, pattern="^(percentage|per_area|fixed)$")
    rate: float | None = Field(default=None, ge=0, le=1000000000)
    area_unit: str | None = Field(default=None, pattern="^(Ropani|Bigha|Katha|Hectare)$")
    cap: float | None = Field(default=None, ge=0, le=100000000000)
    subsidy_rule_id: int | None = Field(default=None, gt=0)
    starts_on: date | None = None
    ends_on: date | None = None
    is_active: bool | None = None


def canonical_crop_name(value: str) -> str:
    normalized = " ".join(value.casefold().replace("/", " ").split())
    if normalized in {"rice", "paddy", "rice paddy", "paddy rice"}:
        return "rice"
    return normalized


class TransitionRequest(BaseModel):
    new_status: str = Field(pattern="^(UNDER_REVIEW|APPROVED_AWAITING_PAYMENT|PAYMENT_PROCESSING|PAID_AWAITING_ISSUANCE|ACTIVE|ADDITIONAL_INFORMATION_REQUIRED|REJECTED|EXPIRED)$")
    reason: str | None = Field(default=None, max_length=1000)


def _clean_date(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise HTTPException(status_code=422, detail="Dates must use YYYY-MM-DD")


def _geometry_json(value) -> str | None:
    if value is None:
        return None
    try:
        encoded = json.dumps(value, ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail="Land geometry must contain valid JSON numbers")
    if len(encoded) > 100000:
        raise HTTPException(status_code=422, detail="Land geometry exceeds 100 KB")
    return encoded


def _money(value: Decimal) -> float:
    return float(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def calculate_quote(conn, data: QuoteRequest) -> dict:
    today = date.today().isoformat()
    product = conn.execute(
        """SELECT p.*,v.name AS provider_name,v.is_fictional,v.description AS provider_description
           FROM insurance_products p JOIN insurance_providers v ON v.id=p.provider_id
           WHERE p.id=? AND p.provider_id=1 AND p.is_active=1 AND p.starts_on<=?
             AND (p.ends_on IS NULL OR p.ends_on>=?)""",
        (data.insurance_product_id, today, today),
    ).fetchone()
    if not product:
        raise HTTPException(status_code=404, detail="No active configured product is available")
    if canonical_crop_name(product["crop_name"]) != canonical_crop_name(data.crop_name):
        raise HTTPException(status_code=422, detail="This product is configured for a different crop")
    if product["premium_type"] == "per_area" and product["area_unit"] != data.area_unit:
        raise HTTPException(status_code=422, detail=f"This product is priced per {product['area_unit']}")

    rate = Decimal(str(product["rate"]))
    crop_value = Decimal(str(data.crop_value))
    area = Decimal(str(data.land_area))
    if product["premium_type"] == "percentage":
        base = crop_value
        uncapped = base * rate / Decimal("100")
    elif product["premium_type"] == "per_area":
        base = area
        uncapped = base * rate
    else:
        base = Decimal("1")
        uncapped = rate
    premium = min(uncapped, Decimal(str(product["cap"]))) if product["cap"] is not None else uncapped

    subsidy = Decimal("0")
    subsidy_info = None
    rule_id = product["subsidy_rule_id"]
    if rule_id:
        rule = conn.execute(
            """SELECT * FROM subsidy_rules WHERE id=? AND is_active=1 AND starts_on<=?
               AND (ends_on IS NULL OR ends_on>=?)""",
            (rule_id, today, today),
        ).fetchone()
        if rule:
            try:
                rule_quote=calculate_subsidy_rule(rule,crop=product["crop_name"],district=data.district,season=data.season,area=data.land_area,area_unit=data.area_unit,insured_value=data.crop_value,premium=float(premium))
                subsidy=min(Decimal(str(rule_quote["estimate"])),premium)
                subsidy_info={"rule_id":rule["id"],"program":rule["program_name"],"source_reference":rule["source_reference"],**rule_quote,"eligibility":"NOT_CONFIRMED"}
            except HTTPException as error:
                if error.status_code != 422: raise
                subsidy_info={"rule_id":rule["id"],"program":rule["program_name"],"source_reference":rule["source_reference"],"eligibility":"DOES_NOT_MATCH_INPUTS","reason":error.detail}
    contribution = max(premium - subsidy, Decimal("0"))
    subsidy_status = (
        "NO_MATCHING_RULE_CONFIGURED" if subsidy_info is None
        else "NOT_CONFIRMED" if subsidy_info.get("eligibility") == "NOT_CONFIRMED"
        else "RULE_DOES_NOT_MATCH_INPUTS"
    )
    return {
        "provider": {"name": product["provider_name"], "fictional": bool(product["is_fictional"]), "description": product["provider_description"]},
        "product": {"id": product["id"], "name": product["name"], "crop_name": product["crop_name"]},
        "currency": "NPR", "quote_status": "ESTIMATE_ONLY",
        "estimated_premium": _money(premium), "estimated_subsidy": _money(subsidy),
        "estimated_farmer_contribution": _money(contribution),
        "subsidy_status": subsidy_status,
        "breakdown": {
            "premium_type": product["premium_type"], "rate": product["rate"],
            "base": _money(base), "uncapped_premium": _money(uncapped),
            "premium_cap": product["cap"], "subsidy_rule": subsidy_info,
        },
        "disclaimer": "Demonstration quote only. It is not an offer or entitlement; an insurance officer must confirm product eligibility, final premium, and any subsidy.",
    }


def _record_status(conn, application_id: int, previous: str | None, new: str, actor_id: int, reason: str | None):
    conn.execute(
        "INSERT INTO application_status_history(application_id,previous_status,new_status,actor_id,reason) VALUES(?,?,?,?,?)",
        (application_id, previous, new, actor_id, reason),
    )


def transition_application_record(application_id: int, new_status: str, actor: dict, reason: str | None = None) -> dict:
    if new_status in {"PAYMENT_PROCESSING", "PAID_AWAITING_ISSUANCE", "ACTIVE"}:
        raise HTTPException(status_code=501, detail="Payment and policy issuance transitions are reserved for a future integration")
    with get_connection() as conn:
        app=conn.execute("SELECT * FROM applications WHERE id=?",(application_id,)).fetchone()
        if not app: raise HTTPException(status_code=404,detail="Application not found")
        previous=app["workflow_status"] or "SUBMITTED"
        if new_status not in TRANSITIONS.get(previous,set()):
            raise HTTPException(status_code=409,detail=f"Transition {previous} -> {new_status} is not allowed")
        if new_status in {"ADDITIONAL_INFORMATION_REQUIRED","REJECTED","EXPIRED","PAYMENT_PROCESSING","PAID_AWAITING_ISSUANCE","ACTIVE"} and not (reason or "").strip():
            raise HTTPException(status_code=422,detail="A decision reason is required for this transition")
        if new_status=="APPROVED_AWAITING_PAYMENT" and app["land_verification_status"]!="verified":
            raise HTTPException(status_code=409,detail="Parcel must be verified before application approval")
        if new_status=="APPROVED_AWAITING_PAYMENT" and app["insurance_product_id"] and app["estimated_premium"] is None:
            raise HTTPException(status_code=409,detail="A server-calculated quote is required before approval")
        changed=conn.execute("UPDATE applications SET workflow_status=?,status=?,updated_at=CURRENT_TIMESTAMP,review_reason=CASE WHEN ? IN ('REJECTED','EXPIRED') THEN ? ELSE review_reason END,information_requested=CASE WHEN ?='ADDITIONAL_INFORMATION_REQUIRED' THEN ? ELSE information_requested END,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND workflow_status=?",(new_status,LEGACY_STATUS[new_status],new_status,reason,new_status,reason,actor["id"],application_id,previous))
        if changed.rowcount!=1: raise HTTPException(status_code=409,detail="Application state changed; reload before retrying")
        _record_status(conn,application_id,previous,new_status,actor["id"],reason)
        return dict(conn.execute("SELECT * FROM applications WHERE id=?",(application_id,)).fetchone())


def submit_application_record(data: InsuranceApplication, user: dict, draft_id: int | None = None) -> dict:
    if user["role"] != "farmer":
        raise HTTPException(status_code=403, detail="Only farmers may submit insurance applications")
    if user["id"] != data.farmer_id:
        raise HTTPException(status_code=403, detail="Access denied")
    for field in ("legal_name","province","crop_name","farming_type","address","district","municipality","ward","kitta_number","season","ownership_type","area_unit"):
        value=getattr(data,field)
        if not isinstance(value,str) or not value.strip():
            raise HTTPException(status_code=422,detail=f"{field.replace('_',' ').title()} cannot be blank")
    if len(set(data.land_document_ids)) != len(data.land_document_ids) or len(set(data.identity_document_ids)) != len(data.identity_document_ids):
        raise HTTPException(status_code=422, detail="Duplicate land documents were supplied")
    if not data.land_document_ids:
        raise HTTPException(status_code=422, detail="Upload land ownership or tenancy authorization documents first")
    if not data.identity_document_ids:
        raise HTTPException(status_code=422, detail="Upload an identity document before submission")
    if not data.insurance_product_id:
        raise HTTPException(status_code=422, detail="Select a configured insurance product before submission")
    planting_date = _clean_date(data.planting_date)
    harvest_date = _clean_date(data.harvest_date)
    if planting_date and harvest_date and harvest_date < planting_date:
        raise HTTPException(status_code=422, detail="Harvest date must be on or after planting date")
    geometry_json = _geometry_json(data.land_geometry)

    with get_connection() as conn:
        farmer = conn.execute("SELECT id,full_name FROM farmers WHERE id=? AND role='farmer'", (user["id"],)).fetchone()
        if not farmer:
            raise HTTPException(status_code=404, detail="Farmer account was not found")
        if draft_id is not None:
            draft = conn.execute("SELECT * FROM application_drafts WHERE id=? AND farmer_id=?", (draft_id,user["id"])).fetchone()
            if not draft:
                raise HTTPException(status_code=404, detail="Draft not found")
            if draft["status"] != "DRAFT":
                raise HTTPException(status_code=409, detail="This draft has already been submitted")
            placeholders = ",".join("?" for _ in data.land_document_ids)
            docs = conn.execute(
                f"SELECT id FROM private_documents WHERE farmer_id=? AND draft_id=? AND id IN ({placeholders})",
                [user["id"],draft_id,*data.land_document_ids],
            ).fetchall()
            identity_docs = conn.execute(
                f"SELECT id FROM private_documents WHERE farmer_id=? AND draft_id=? AND category='identity' AND id IN ({','.join('?' for _ in data.identity_document_ids)})",
                [user["id"],draft_id,*data.identity_document_ids],
            ).fetchall()
        else:
            placeholders = ",".join("?" for _ in data.land_document_ids)
            docs = conn.execute(
                f"SELECT id FROM private_documents WHERE farmer_id=? AND kind='land' AND (category IS NULL OR category IN ('land_ownership','tenancy_authorization')) AND application_id IS NULL AND draft_id IS NULL AND id IN ({placeholders})",
                [user["id"],*data.land_document_ids],
            ).fetchall()
            identity_docs = conn.execute(
                f"SELECT id FROM private_documents WHERE farmer_id=? AND category='identity' AND application_id IS NULL AND draft_id IS NULL AND id IN ({','.join('?' for _ in data.identity_document_ids)})",
                [user["id"],*data.identity_document_ids],
            ).fetchall()
        if len(docs) != len(data.land_document_ids):
            raise HTTPException(status_code=422, detail="Upload valid land ownership or tenancy documents first")
        if len(identity_docs) != len(data.identity_document_ids):
            raise HTTPException(status_code=422, detail="Upload a valid identity document first")

        quote = calculate_quote(conn, QuoteRequest(
            insurance_product_id=data.insurance_product_id, crop_name=data.crop_name,
            land_area=data.land_area, area_unit=data.area_unit, crop_value=data.crop_value,
            district=data.district, season=data.season,
        ))
        legal_match = " ".join(data.legal_name.split()).casefold() == " ".join(farmer["full_name"].split()).casefold()
        cursor = conn.execute(
            """INSERT INTO applications
              (farmer_name,farmer_id,crop_name,land_area,address,planting_date,status,
               area_unit,harvest_date,crop_value,notes,requested_coverage,district,
               municipality,ward,kitta_number,ownership_type,land_verification_status,
               land_verification_reason,season,workflow_status,updated_at,
               insurance_product_id,estimated_premium,estimated_subsidy,
              estimated_farmer_contribution,quote_breakdown_json,land_geometry_json,province,crop_variety,farming_type)
              VALUES(?,?,?,?,?,?,'pending',?,?,?,?,?,?,?,?,?,?,?, ?,?,'SUBMITTED',CURRENT_TIMESTAMP,?,?,?,?,?,?,?,?,?)""",
            (data.legal_name,user["id"],data.crop_name,data.land_area,data.address,
             planting_date,data.area_unit,harvest_date,data.crop_value,data.notes,
             data.requested_coverage,data.district,data.municipality,data.ward,
             data.kitta_number,data.ownership_type,
             "pending" if legal_match else "under_review",
             None if legal_match else "Legal name needs manual officer comparison",
             data.season,data.insurance_product_id,
             quote["estimated_premium"] if quote else None,
             quote["estimated_subsidy"] if quote else None,
             quote["estimated_farmer_contribution"] if quote else None,
             json.dumps(quote,ensure_ascii=False) if quote else None,geometry_json,
             data.province,data.crop_variety,data.farming_type),
        )
        app_id = cursor.lastrowid
        reference = f"BALI-{app_id:08d}"
        conn.execute("UPDATE applications SET application_ref=? WHERE id=?", (reference,app_id))
        all_document_ids = [*data.land_document_ids, *data.identity_document_ids]
        all_placeholders = ",".join("?" for _ in all_document_ids)
        conn.execute(
            f"UPDATE private_documents SET application_id=? WHERE farmer_id=? AND id IN ({all_placeholders})",
            [app_id,user["id"],*all_document_ids],
        )
        _record_status(conn,app_id,None,"SUBMITTED",user["id"],"Farmer submitted application")
        if draft_id is not None:
            changed = conn.execute(
                "UPDATE application_drafts SET status='SUBMITTED',application_id=?,submitted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND farmer_id=? AND status='DRAFT'",
                (app_id,draft_id,user["id"]),
            )
            if changed.rowcount != 1:
                raise HTTPException(status_code=409, detail="Draft was already submitted")
        row = conn.execute("SELECT * FROM applications WHERE id=?", (app_id,)).fetchone()
        return dict(row)


@router.get("/provider")
def get_provider(_user: dict = Depends(get_current_user)):
    return {"name": PROVIDER_NAME, "fictional": True, "description": PROVIDER_NOTE}


@router.get("/products")
def list_products(
    crop_name: str | None = Query(default=None, min_length=2, max_length=100),
    include_inactive: bool = False,
    user: dict = Depends(get_current_user),
):
    if include_inactive and user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Only administrators may list inactive or not-yet-effective products")
    today = date.today().isoformat()
    eligibility = "" if include_inactive else "AND p.is_active=1 AND p.starts_on<=? AND (p.ends_on IS NULL OR p.ends_on>=?)"
    params = () if include_inactive else (today, today)
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT p.id,p.name,p.crop_name,p.premium_type,p.rate,p.area_unit,p.cap,
                      p.subsidy_rule_id,p.starts_on,p.ends_on,p.is_active,p.seed_key,
                      sr.program_name AS subsidy_program,sr.source_reference AS subsidy_source,
                      sr.basis AS subsidy_basis,sr.rule_type AS subsidy_rule_type,sr.rate AS subsidy_rate,
                      v.name AS provider_name,v.is_fictional,v.description AS provider_description
               FROM insurance_products p JOIN insurance_providers v ON v.id=p.provider_id
               LEFT JOIN subsidy_rules sr ON sr.id=p.subsidy_rule_id
               WHERE p.provider_id=1 """ + eligibility + " ORDER BY p.crop_name,p.name",
            params,
        ).fetchall()
    products = [dict(row) for row in rows]
    if crop_name:
        requested_crop = canonical_crop_name(crop_name)
        products = [row for row in products if canonical_crop_name(row["crop_name"]) == requested_crop]
    return {"provider":{"name":PROVIDER_NAME,"fictional":True,"description":PROVIDER_NOTE},"products":products}


@router.post("/products", status_code=201)
def create_product(data: ProductCreate, user: dict = Depends(get_current_user)):
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Administrator access required to configure demo insurance products")
    if data.ends_on and data.ends_on < data.starts_on:
        raise HTTPException(status_code=422, detail="Product end date must not precede its start date")
    if data.crop_name.strip() == "*":
        raise HTTPException(status_code=422, detail="Configure products for a specific crop; wildcard premium rates are not allowed")
    if len(data.name.strip())<2 or len(data.crop_name.strip())<2:
        raise HTTPException(status_code=422,detail="Product name and crop must contain at least 2 non-space characters")
    if data.premium_type == "percentage" and data.rate > 100:
        raise HTTPException(status_code=422, detail="Percentage premium rate cannot exceed 100")
    with get_connection() as conn:
        if data.subsidy_rule_id and not conn.execute("SELECT 1 FROM subsidy_rules WHERE id=?",(data.subsidy_rule_id,)).fetchone():
            raise HTTPException(status_code=422, detail="Subsidy rule not found")
        cursor = conn.execute(
            """INSERT INTO insurance_products(provider_id,name,crop_name,premium_type,rate,
              area_unit,cap,subsidy_rule_id,starts_on,ends_on,is_active,created_by)
              VALUES(1,?,?,?,?,?,?,?,?,?,?,?)""",
            (data.name.strip(),data.crop_name.strip(),data.premium_type,data.rate,
             data.area_unit,data.cap,data.subsidy_rule_id,data.starts_on.isoformat(),
             data.ends_on.isoformat() if data.ends_on else None,int(data.is_active),user["id"]),
        )
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,reason,actor_id) VALUES('insurance_product',?,'product_created',?,?)",(cursor.lastrowid,PROVIDER_NOTE,user["id"]))
    return {"product_id":cursor.lastrowid,"provider":PROVIDER_NAME,"fictional":True}


@router.patch("/products/{product_id}")
def update_product(product_id: int, data: ProductUpdate, user: dict = Depends(get_current_user)):
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Administrator access required to configure demo insurance products")
    changes = data.dict(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=422, detail="Provide at least one product field")
    with get_connection() as conn:
        existing = conn.execute("SELECT * FROM insurance_products WHERE id=? AND provider_id=1",(product_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Insurance product not found")
        for field in ("name","crop_name","premium_type","rate","area_unit","starts_on","is_active"):
            if field in changes and changes[field] is None:
                raise HTTPException(status_code=422,detail=f"{field.replace('_',' ').title()} cannot be null")
        if "name" in changes:
            changes["name"]=changes["name"].strip()
            if len(changes["name"])<2: raise HTTPException(status_code=422,detail="Product name must contain at least 2 non-space characters")
        if "crop_name" in changes:
            changes["crop_name"]=changes["crop_name"].strip()
            if len(changes["crop_name"])<2: raise HTTPException(status_code=422,detail="Crop name must contain at least 2 non-space characters")
        if changes.get("crop_name", existing["crop_name"]).strip() == "*":
            raise HTTPException(status_code=422, detail="Configure products for a specific crop; wildcard premium rates are not allowed")
        if changes.get("premium_type", existing["premium_type"]) == "percentage" and changes.get("rate", existing["rate"]) is not None and changes.get("rate", existing["rate"]) > 100:
            raise HTTPException(status_code=422, detail="Percentage premium rate cannot exceed 100")
        merged_start = changes.get("starts_on", existing["starts_on"])
        merged_end = changes.get("ends_on", existing["ends_on"])
        merged_start = merged_start.isoformat() if isinstance(merged_start,date) else merged_start
        merged_end = merged_end.isoformat() if isinstance(merged_end,date) else merged_end
        if merged_end and merged_end < merged_start:
            raise HTTPException(status_code=422, detail="Product end date must not precede its start date")
        subsidy_id=changes.get("subsidy_rule_id",existing["subsidy_rule_id"])
        if subsidy_id is not None and not conn.execute("SELECT 1 FROM subsidy_rules WHERE id=?",(subsidy_id,)).fetchone():
            raise HTTPException(status_code=422,detail="Subsidy rule not found")
        for field in ("starts_on","ends_on"):
            if isinstance(changes.get(field),date): changes[field]=changes[field].isoformat()
        if "is_active" in changes: changes["is_active"]=int(changes["is_active"])
        fields = ",".join(f"{name}=?" for name in changes)
        conn.execute(f"UPDATE insurance_products SET {fields} WHERE id=?",[*changes.values(),product_id])
        conn.execute("INSERT INTO agriculture_audit_log(entity_type,entity_id,action,reason,actor_id) VALUES('insurance_product',?,'product_updated',?,?)",(product_id,json.dumps(changes,default=str),user["id"]))
    return {"product_id":product_id,"updated_fields":list(changes)}


@router.post("/quote")
def quote_application(data: QuoteRequest, user: dict = Depends(get_current_user)):
    if user["role"] != "farmer":
        raise HTTPException(status_code=403, detail="Only farmers may request an application quote")
    with get_connection() as conn:
        return calculate_quote(conn,data)


@router.post("/drafts", status_code=201)
def create_draft(data: DraftData, user: dict = Depends(get_current_user)):
    if user["role"] != "farmer":
        raise HTTPException(status_code=403, detail="Only farmers may create application drafts")
    payload = data.dict(exclude_unset=True)
    _geometry_json(payload.get("land_geometry"))
    reference = "DRAFT-" + uuid.uuid4().hex[:12].upper()
    with get_connection() as conn:
        cursor = conn.execute("INSERT INTO application_drafts(farmer_id,draft_ref,payload_json) VALUES(?,?,?)",(user["id"],reference,json.dumps(payload,ensure_ascii=False,allow_nan=False)))
    return {"id":cursor.lastrowid,"draft_ref":reference,"status":"DRAFT","data":payload}


@router.get("/drafts")
def list_drafts(user: dict = Depends(get_current_user)):
    if user["role"] != "farmer":
        raise HTTPException(status_code=403, detail="Farmer access required")
    with get_connection() as conn:
        rows = conn.execute("SELECT id,draft_ref,status,application_id,created_at,updated_at,submitted_at FROM application_drafts WHERE farmer_id=? ORDER BY updated_at DESC",(user["id"],)).fetchall()
    return {"drafts":[dict(row) for row in rows]}


@router.get("/drafts/{draft_id}")
def get_draft(draft_id: int, user: dict = Depends(get_current_user)):
    if user["role"]!="farmer": raise HTTPException(status_code=403,detail="Farmer access required")
    with get_connection() as conn:
        row=conn.execute("SELECT * FROM application_drafts WHERE id=?",(draft_id,)).fetchone()
    if not row: raise HTTPException(status_code=404,detail="Draft not found")
    if row["farmer_id"] != user["id"]: raise HTTPException(status_code=403,detail="Access denied")
    result=dict(row); result["data"]=json.loads(result.pop("payload_json")); return result


@router.get("/drafts/{draft_id}/documents")
def list_draft_documents(draft_id:int,user:dict=Depends(get_current_user)):
    if user["role"]!="farmer": raise HTTPException(status_code=403,detail="Farmer access required")
    with get_connection() as conn:
        draft=conn.execute("SELECT farmer_id FROM application_drafts WHERE id=?",(draft_id,)).fetchone()
        if not draft: raise HTTPException(status_code=404,detail="Draft not found")
        if draft["farmer_id"]!=user["id"]: raise HTTPException(status_code=403,detail="Access denied")
        rows=conn.execute("SELECT id,category,original_name,media_type,created_at FROM private_documents WHERE draft_id=? ORDER BY id",(draft_id,)).fetchall()
    return {"documents":[dict(row) for row in rows]}


@router.delete("/drafts/{draft_id}/documents/{document_id}", status_code=204)
def remove_draft_document(draft_id: int, document_id: int, user: dict = Depends(get_current_user)):
    if user["role"] != "farmer":
        raise HTTPException(status_code=403, detail="Farmer access required")
    with get_connection() as conn:
        row = conn.execute(
            "SELECT d.stored_name FROM private_documents d JOIN application_drafts a ON a.id=d.draft_id WHERE d.id=? AND d.draft_id=? AND d.farmer_id=? AND a.farmer_id=? AND a.status='DRAFT'",
            (document_id, draft_id, user["id"], user["id"]),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Draft document not found")
        stored_name = row["stored_name"]
        if not stored_name or Path(stored_name).name != stored_name:
            raise HTTPException(status_code=404, detail="Stored document is unavailable")
        root = PRIVATE_DIR.resolve()
        path = (root / stored_name).resolve()
        if root not in path.parents:
            raise HTTPException(status_code=404, detail="Stored document is unavailable")
        conn.execute("DELETE FROM private_documents WHERE id=?", (document_id,))
        path.unlink(missing_ok=True)
    return None


@router.patch("/drafts/{draft_id}")
def update_draft(draft_id:int,data:DraftData,user:dict=Depends(get_current_user)):
    if user["role"]!="farmer": raise HTTPException(status_code=403,detail="Farmer access required")
    changes=data.dict(exclude_unset=True)
    if not changes: raise HTTPException(status_code=422,detail="Provide at least one field to update")
    with get_connection() as conn:
        row=conn.execute("SELECT * FROM application_drafts WHERE id=?",(draft_id,)).fetchone()
        if not row: raise HTTPException(status_code=404,detail="Draft not found")
        if row["farmer_id"]!=user["id"]: raise HTTPException(status_code=403,detail="Access denied")
        if row["status"]!="DRAFT": raise HTTPException(status_code=409,detail="Submitted drafts cannot be changed")
        merged=json.loads(row["payload_json"]); merged.update(changes)
        _geometry_json(merged.get("land_geometry"))
        updated=conn.execute("UPDATE application_drafts SET payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND farmer_id=? AND status='DRAFT'",(json.dumps(merged,ensure_ascii=False,allow_nan=False),draft_id,user["id"]))
        if updated.rowcount!=1: raise HTTPException(status_code=409,detail="Draft state changed; reload before retrying")
    return {"id":draft_id,"draft_ref":row["draft_ref"],"status":"DRAFT","data":merged}


@router.patch("/{application_id}/corrections")
def correct_application(application_id:int,data:DraftData,user:dict=Depends(get_current_user)):
    if user["role"]!="farmer": raise HTTPException(status_code=403,detail="Farmer access required")
    changes=data.dict(exclude_unset=True)
    if not changes: raise HTTPException(status_code=422,detail="Provide at least one correction")
    with get_connection() as conn:
        app=conn.execute("SELECT * FROM applications WHERE id=?",(application_id,)).fetchone()
        if not app: raise HTTPException(status_code=404,detail="Application not found")
        if app["farmer_id"]!=user["id"]: raise HTTPException(status_code=403,detail="Access denied")
        if app["workflow_status"]!="ADDITIONAL_INFORMATION_REQUIRED": raise HTTPException(status_code=409,detail="Corrections are allowed only when requested by an authorized reviewer")
        doc_ids=[r["id"] for r in conn.execute("SELECT id FROM private_documents WHERE application_id=? AND farmer_id=? AND kind='land' AND (category IS NULL OR category IN ('land_ownership','tenancy_authorization'))",(application_id,user["id"]))]
        identity_ids=[r["id"] for r in conn.execute("SELECT id FROM private_documents WHERE application_id=? AND farmer_id=? AND category='identity'",(application_id,user["id"]))]
        merged={key:app[key] for key in ("province","crop_name","crop_variety","farming_type","land_area","area_unit","address","planting_date","harvest_date","crop_value","notes","district","municipality","ward","kitta_number","ownership_type","season","insurance_product_id")}
        merged["legal_name"]=app["farmer_name"]
        merged["land_geometry"]=json.loads(app["land_geometry_json"]) if app["land_geometry_json"] else None
        merged.update(changes)
        merged.update(farmer_id=user["id"],land_document_ids=doc_ids,identity_document_ids=identity_ids)
        try:
            corrected=InsuranceApplication(**merged)
        except Exception as error:
            raise HTTPException(status_code=422,detail=f"Corrected application is incomplete: {error}")
        quote=calculate_quote(conn,QuoteRequest(insurance_product_id=corrected.insurance_product_id,crop_name=corrected.crop_name,land_area=corrected.land_area,area_unit=corrected.area_unit,crop_value=corrected.crop_value,district=corrected.district,season=corrected.season)) if corrected.insurance_product_id else None
        changed=conn.execute("""UPDATE applications SET farmer_name=?,province=?,crop_name=?,crop_variety=?,farming_type=?,land_area=?,area_unit=?,address=?,planting_date=?,harvest_date=?,crop_value=?,notes=?,district=?,municipality=?,ward=?,kitta_number=?,ownership_type=?,season=?,insurance_product_id=?,land_geometry_json=?,estimated_premium=?,estimated_subsidy=?,estimated_farmer_contribution=?,quote_breakdown_json=?,workflow_status='SUBMITTED',status='pending',information_requested=NULL,land_verification_status='pending',land_verification_reason=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND workflow_status='ADDITIONAL_INFORMATION_REQUIRED'""",(corrected.legal_name,corrected.province,corrected.crop_name,corrected.crop_variety,corrected.farming_type,corrected.land_area,corrected.area_unit,corrected.address,_clean_date(corrected.planting_date),_clean_date(corrected.harvest_date),corrected.crop_value,corrected.notes,corrected.district,corrected.municipality,corrected.ward,corrected.kitta_number,corrected.ownership_type,corrected.season,corrected.insurance_product_id,_geometry_json(corrected.land_geometry),quote["estimated_premium"] if quote else None,quote["estimated_subsidy"] if quote else None,quote["estimated_farmer_contribution"] if quote else None,json.dumps(quote,ensure_ascii=False) if quote else None,application_id))
        if changed.rowcount!=1: raise HTTPException(status_code=409,detail="Application state changed; reload before retrying")
        _record_status(conn,application_id,"ADDITIONAL_INFORMATION_REQUIRED","SUBMITTED",user["id"],"Farmer submitted requested corrections")
        result=dict(conn.execute("SELECT * FROM applications WHERE id=?",(application_id,)).fetchone())
    return {"application":result}


@router.post("/drafts/{draft_id}/submit", status_code=201)
def submit_draft(draft_id:int,user:dict=Depends(get_current_user)):
    if user["role"] != "farmer":
        raise HTTPException(status_code=403, detail="Only farmers may submit application drafts")
    with get_connection() as conn:
        row=conn.execute("SELECT * FROM application_drafts WHERE id=?",(draft_id,)).fetchone()
        if not row: raise HTTPException(status_code=404,detail="Draft not found")
        if row["farmer_id"]!=user["id"]: raise HTTPException(status_code=403,detail="Access denied")
        if row["status"]!="DRAFT": raise HTTPException(status_code=409,detail="This draft has already been submitted")
        data_payload=json.loads(row["payload_json"])
        docs=conn.execute("SELECT id FROM private_documents WHERE farmer_id=? AND draft_id=? AND kind='land' AND category IN ('land_ownership','tenancy_authorization')",(user["id"],draft_id)).fetchall()
        identity_docs=conn.execute("SELECT id FROM private_documents WHERE farmer_id=? AND draft_id=? AND category='identity'",(user["id"],draft_id)).fetchall()
    data_payload["farmer_id"]=user["id"]
    data_payload["land_document_ids"]=[doc["id"] for doc in docs]
    data_payload["identity_document_ids"]=[doc["id"] for doc in identity_docs]
    try:
        data=InsuranceApplication(**data_payload)
    except Exception as error:
        raise HTTPException(status_code=422,detail=f"Complete the required application fields before submission: {error}")
    if not data.insurance_product_id:
        raise HTTPException(status_code=422,detail="Select a configured crop insurance product before submission")
    application=submit_application_record(data,user,draft_id=draft_id)
    return {"message":"Application submitted","application":application}


@router.post("/drafts/{draft_id}/documents", status_code=201)
async def upload_draft_document(draft_id:int,category:str=Form(...,pattern="^(identity|land_ownership|tenancy_authorization|crop_photo|other)$"),file:UploadFile=File(...),user:dict=Depends(get_current_user)):
    if user["role"]!="farmer": raise HTTPException(status_code=403,detail="Farmer access required")
    with get_connection() as conn:
        draft=conn.execute("SELECT status FROM application_drafts WHERE id=? AND farmer_id=?",(draft_id,user["id"])).fetchone()
    if not draft: raise HTTPException(status_code=404,detail="Draft not found")
    if draft["status"]!="DRAFT": raise HTTPException(status_code=409,detail="Submitted drafts cannot accept uploads")
    content=await file.read(10*1024*1024+1)
    return store_private_document(content=content,filename=file.filename,media_type=file.content_type,farmer_id=user["id"],category=category,draft_id=draft_id)


@router.post("/{application_id}/documents", status_code=201)
async def upload_application_document(application_id:int,category:str=Form(...,pattern="^(identity|land_ownership|tenancy_authorization|crop_photo|other)$"),file:UploadFile=File(...),user:dict=Depends(get_current_user)):
    if user["role"]!="farmer": raise HTTPException(status_code=403,detail="Farmer access required")
    with get_connection() as conn:
        app=conn.execute("SELECT farmer_id,workflow_status FROM applications WHERE id=?",(application_id,)).fetchone()
    if not app: raise HTTPException(status_code=404,detail="Application not found")
    if app["farmer_id"]!=user["id"]: raise HTTPException(status_code=403,detail="Access denied")
    if app["workflow_status"] not in {"DRAFT","ADDITIONAL_INFORMATION_REQUIRED"}: raise HTTPException(status_code=409,detail="Documents may only be attached during draft or authorized correction")
    content=await file.read(10*1024*1024+1)
    return store_private_document(content=content,filename=file.filename,media_type=file.content_type,farmer_id=user["id"],category=category,application_id=application_id)


@router.get("/{application_id}/documents")
def list_application_documents(application_id:int,user:dict=Depends(get_current_user)):
    with get_connection() as conn:
        app=conn.execute("SELECT farmer_id FROM applications WHERE id=?",(application_id,)).fetchone()
        if not app: raise HTTPException(status_code=404,detail="Application not found")
        if user["role"] not in {"admin","insurance_officer"} and app["farmer_id"]!=user["id"]: raise HTTPException(status_code=403,detail="Access denied")
        rows=conn.execute("SELECT id,category,original_name,media_type,created_at FROM private_documents WHERE application_id=? ORDER BY id",(application_id,)).fetchall()
    return {"documents":[dict(row) for row in rows]}


@router.get("/documents/{document_id}")
def download_application_document(document_id:int,user:dict=Depends(get_current_user)):
    row,path=get_private_document(document_id,user)
    if row["application_id"] is None and row["draft_id"] is None:
        raise HTTPException(status_code=404,detail="Application document not found")
    return FileResponse(path,media_type=row["media_type"],headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Disposition":"inline"})


@router.patch("/{application_id}/transition")
def transition_application(application_id:int,data:TransitionRequest,user:dict=Depends(get_current_user)):
    if user["role"] not in {"admin","insurance_officer"}:
        raise HTTPException(status_code=403,detail="Insurance staff access required")
    row=transition_application_record(application_id,data.new_status,user,data.reason)
    return {"application":row,"payment_or_issuance_integration":False}


@router.get("/{application_id}/history")
def application_history(application_id:int,user:dict=Depends(get_current_user)):
    with get_connection() as conn:
        app=conn.execute("SELECT farmer_id FROM applications WHERE id=?",(application_id,)).fetchone()
        if not app: raise HTTPException(status_code=404,detail="Application not found")
        if user["role"] not in {"admin","insurance_officer"} and app["farmer_id"]!=user["id"]: raise HTTPException(status_code=403,detail="Access denied")
        rows=conn.execute("SELECT h.*,f.full_name AS actor_name FROM application_status_history h JOIN farmers f ON f.id=h.actor_id WHERE h.application_id=? ORDER BY h.id",(application_id,)).fetchall()
    return {"history":[dict(row) for row in rows]}
