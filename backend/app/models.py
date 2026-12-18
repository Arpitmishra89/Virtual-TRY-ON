from __future__ import annotations

from datetime import datetime
from pydantic import BaseModel, Field
from .config import TemplateId


class GarmentRecord(BaseModel):
    """Catalog metadata returned for each processed merchant garment texture."""

    id: str
    name: str = Field(min_length=1, max_length=120)
    template_id: TemplateId
    texture_url: str
    thumbnail_url: str
    dominant_color: str
    width: int
    height: int
    created_at: datetime


class HealthResponse(BaseModel):
    status: str
    storage_backend: str
    enable_rembg: bool
    supported_templates: list[TemplateId]
    garment_count: int

