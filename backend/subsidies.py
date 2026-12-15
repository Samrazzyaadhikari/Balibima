"""Shared server-side calculations for source-backed subsidy rules."""
from decimal import Decimal, ROUND_HALF_UP

from fastapi import HTTPException


def money(value: Decimal) -> float:
    return float(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def calculate_subsidy_rule(rule, *, crop: str, district: str, season: str,
                           area: float, area_unit: str, insured_value: float,
                           premium: float | None = None) -> dict:
    if rule["rule_type"] == "per_area" and rule["area_unit"] != area_unit:
        raise HTTPException(status_code=422, detail=f"This rule is priced per {rule['area_unit']}; choose an area in that unit")
    conditions = (("crop_name", crop), ("district", district), ("season", season))
    for field, actual in conditions:
        expected = rule[field]
        if expected != "*" and expected.casefold() != actual.casefold():
            raise HTTPException(status_code=422, detail="Inputs do not meet this program rule's crop, location, or season conditions")
    if area < rule["minimum_area"]:
        raise HTTPException(status_code=422, detail="Inputs do not meet this program rule's minimum-area condition")

    basis_name = rule["basis"] if "basis" in rule.keys() else "insured_value"
    rate = Decimal(str(rule["rate"]))
    if rule["rule_type"] == "per_area":
        base = Decimal(str(area))
        raw = base * rate
    elif rule["rule_type"] == "percentage":
        if basis_name == "premium":
            if premium is None:
                raise HTTPException(
                    status_code=422,
                    detail="This subsidy is calculated from an insurance product premium; request the product quotation instead.",
                )
            base = Decimal(str(premium))
        else:
            base = Decimal(str(insured_value))
        raw = base * rate / Decimal("100")
    else:
        base = Decimal("1")
        raw = rate
    capped = min(raw, Decimal(str(rule["cap"]))) if rule["cap"] is not None else raw
    return {
        "estimate": money(capped),
        "uncapped_estimate": money(raw),
        "base": money(base),
        "cap": rule["cap"],
        "rule_type": rule["rule_type"],
        "basis": basis_name,
        "rate": rule["rate"],
        "area_unit": rule["area_unit"],
    }
