from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Annotated
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from .config import (
    ALLOWED_IMAGE_MIME_TYPES,
    SUPPORTED_TEMPLATES,
    Settings,
    TemplateId,
)
from .models import GarmentRecord, HealthResponse
from .services.uv_pipeline import project_garment_to_uv_assets
from .storage import CatalogStore, LocalStorageAdapter, StorageAdapter


def _build_storage(settings: Settings) -> StorageAdapter:
    if settings.storage_backend == "s3":
        from .storage import S3StorageAdapter

        return S3StorageAdapter()
    return LocalStorageAdapter(settings.textures_dir, public_prefix="/static/textures")


def create_app(settings_override: Settings | None = None) -> FastAPI:
    settings = settings_override or Settings()
    settings.textures_dir.mkdir(parents=True, exist_ok=True)

    storage = _build_storage(settings)
    catalog = CatalogStore(settings.catalog_path)

    app = FastAPI(
        title="Live AR Virtual Try-On Merchant API",
        version="0.5.0",
        description="Automated merchant flat-lay photo-to-UV projection and garment catalog service.",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=False,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    app.mount(
        "/static/textures",
        StaticFiles(directory=str(settings.textures_dir), check_dir=False),
        name="textures",
    )

    @app.get("/api/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse(
            status="ok",
            storage_backend=settings.storage_backend,
            enable_rembg=settings.enable_rembg,
            supported_templates=list(SUPPORTED_TEMPLATES),
            garment_count=len(catalog.list_records()),
        )

    @app.get("/api/garments", response_model=list[GarmentRecord])
    def list_garments() -> list[GarmentRecord]:
        return catalog.list_records()

    async def _read_validated_upload(file: UploadFile, field_name: str) -> bytes:
        content_type = (file.content_type or "").lower()
        if content_type not in ALLOWED_IMAGE_MIME_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"{field_name} must be a JPEG, PNG, or WebP image (got '{content_type or 'unknown'}').",
            )
        raw = await file.read()
        if len(raw) == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"{field_name} file is empty.",
            )
        if len(raw) > settings.max_upload_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"{field_name} exceeds maximum size of {settings.max_upload_bytes} bytes.",
            )
        return raw

    @app.post(
        "/api/merchants/garments/upload",
        response_model=GarmentRecord,
        status_code=status.HTTP_201_CREATED,
    )
    async def upload_merchant_garment(
        name: Annotated[str, Form(min_length=1, max_length=120)],
        template_id: Annotated[TemplateId, Form()],
        front_image: Annotated[UploadFile, File()],
        back_image: Annotated[UploadFile | None, File()] = None,
    ) -> GarmentRecord:
        clean_name = name.strip()
        if not clean_name:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Garment name cannot be blank.",
            )

        front_bytes = await _read_validated_upload(front_image, "front_image")
        back_bytes = (
            await _read_validated_upload(back_image, "back_image") if back_image is not None else None
        )

        try:
            assets = project_garment_to_uv_assets(
                front_bytes,
                template_id,
                back_bytes=back_bytes,
                uv_size=settings.uv_texture_size,
                thumb_size=settings.thumbnail_size,
                enable_rembg=settings.enable_rembg,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

        garment_id = uuid.uuid4().hex[:12]
        texture_key = f"{garment_id}/albedo.webp"
        thumb_key = f"{garment_id}/thumb.webp"

        texture_url = storage.save_bytes(texture_key, assets.texture_webp)
        thumbnail_url = storage.save_bytes(thumb_key, assets.thumbnail_webp)

        record = GarmentRecord(
            id=garment_id,
            name=clean_name,
            template_id=template_id,
            texture_url=texture_url,
            thumbnail_url=thumbnail_url,
            dominant_color=assets.dominant_color,
            width=assets.width,
            height=assets.height,
            created_at=datetime.now(timezone.utc),
        )
        return catalog.add_record(record)

    @app.delete("/api/garments/{garment_id}", status_code=status.HTTP_200_OK)
    def delete_garment(garment_id: str) -> dict[str, str]:
        removed = catalog.delete_record(garment_id)
        if removed is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Garment '{garment_id}' not found.",
            )
        storage.delete_key(f"{garment_id}/albedo.webp")
        storage.delete_key(f"{garment_id}/thumb.webp")
        return {"deleted": garment_id}

    return app


app = create_app()

