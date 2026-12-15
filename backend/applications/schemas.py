from pydantic import BaseModel, Field
from typing import Optional, Literal


# New insurance application
class InsuranceApplication(BaseModel):
    farmer_id: int = Field(gt=0)
    legal_name: str = Field(min_length=2, max_length=150)
    province: str = Field(min_length=2, max_length=100)
    crop_name: str = Field(min_length=2, max_length=100)
    crop_variety: str | None = Field(default=None, max_length=100)
    farming_type: str = Field(min_length=2, max_length=100)
    land_area: float = Field(gt=0)
    address: str = Field(min_length=2, max_length=200)
    planting_date: Optional[str] = None
    area_unit: Literal["Ropani", "Bigha", "Katha", "Hectare"] = "Ropani"
    harvest_date: Optional[str] = None
    crop_value: float = Field(default=0, ge=0)
    requested_coverage: float | None = Field(default=None, ge=0)
    notes: Optional[str] = None
    district: str = Field(min_length=2, max_length=100)
    municipality: str = Field(min_length=2, max_length=120)
    ward: str = Field(min_length=1, max_length=20)
    kitta_number: str = Field(min_length=1, max_length=100)
    ownership_type: Literal["owned", "leased", "rented", "family"]
    land_document_ids: list[int] = Field(min_length=1, max_length=10)
    identity_document_ids: list[int] = Field(min_length=1, max_length=5)
    season: str = Field(min_length=2, max_length=80)
    insurance_product_id: int | None = Field(default=None, gt=0)
    land_geometry: dict | list | None = None


# Application and claim status update
class ApplicationStatus(BaseModel):
    status: Literal["pending", "approved", "rejected"]


class ClaimStatus(BaseModel):
    status: Literal["pending", "under_review", "approved", "resolved", "rejected"]
