from __future__ import annotations

from pathlib import Path
from typing import Literal
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

TemplateId = Literal["crewneck", "oversized", "longsleeve"]
SUPPORTED_TEMPLATES: tuple[TemplateId, ...] = ("crewneck", "oversized", "longsleeve")
ALLOWED_IMAGE_MIME_TYPES: frozenset[str] = frozenset(
    {"image/jpeg", "image/jpg", "image/png", "image/webp"}
)


class Settings(BaseSettings):
    """Centralized backend configuration loaded from environment variables or .env."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    storage_backend: Literal["local", "s3"] = "local"
    enable_rembg: bool = False
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    max_upload_bytes: int = Field(default=10 * 1024 * 1024, ge=1024)
    uv_texture_size: int = Field(default=1024, ge=256, le=2048)
    thumbnail_size: int = Field(default=256, ge=64, le=512)
    base_dir: Path = Field(default_factory=lambda: Path(__file__).resolve().parent.parent)

    @property
    def storage_dir(self) -> Path:
        return self.base_dir / "storage"

    @property
    def textures_dir(self) -> Path:
        return self.storage_dir / "textures"

    @property
    def catalog_path(self) -> Path:
        return self.storage_dir / "catalog.json"

    @property
    def templates_dir(self) -> Path:
        return self.base_dir / "assets" / "templates"

    @property
    def samples_dir(self) -> Path:
        return self.base_dir / "assets" / "samples"

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

