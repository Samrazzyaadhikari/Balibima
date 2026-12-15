from typing import Literal

from pydantic import BaseModel, Field


class FarmerVerificationUpdate(BaseModel):
    status: Literal["pending", "verified", "rejected"]
    reason: str | None = Field(default=None, max_length=1000)


class FarmerAccountUpdate(BaseModel):
    is_active: bool


class ApplicationReviewUpdate(BaseModel):
    status: Literal["pending", "under_review", "approved", "rejected"]
    confirm_subsidy: bool | None = None
    reason: str | None = Field(default=None, max_length=1000)
    internal_notes: str | None = Field(default=None, max_length=5000)
    information_requested: str | None = Field(default=None, max_length=2000)
    requested_coverage: float | None = Field(default=None, ge=0)
    coverage_limit: float | None = Field(default=None, ge=0)
    deductible: float | None = Field(default=None, ge=0)
    compensation_method: Literal["manual", "loss_capped_after_deductible"] | None = None
    premium_amount: float | None = Field(default=None, ge=0)
    policy_start_date: str | None = Field(default=None, max_length=10)
    policy_end_date: str | None = Field(default=None, max_length=10)


class ClaimReviewUpdate(BaseModel):
    status: Literal[
        "pending",
        "under_review",
        "inspection_required",
        "approved",
        "rejected",
        "resolved",
    ]
    policy_eligibility_confirmed: bool = False
    reported_damage_percent: float | None = Field(default=None, ge=0, le=100)
    affected_area: float | None = Field(default=None, ge=0)
    verified_damage_percent: float | None = Field(default=None, ge=0, le=100)
    verified_affected_area: float | None = Field(default=None, ge=0)
    inspection_findings: str | None = Field(default=None, max_length=5000)
    verified_damage_amount: float | None = Field(default=None, ge=0)
    proposed_compensation: float | None = Field(default=None, ge=0)
    reason: str | None = Field(default=None, max_length=1000)
    payment_status: Literal["not_paid", "paid"] | None = None
    payment_reference: str | None = Field(default=None, max_length=200)
