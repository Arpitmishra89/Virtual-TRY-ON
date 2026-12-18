from __future__ import annotations

import io
from pathlib import Path
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
import pytest
from app.config import Settings
from app.main import create_app


def _make_sample_tee_png(width: int = 400, height: int = 400) -> bytes:
    img = Image.new("RGB", (width, height), (242, 244, 247))
    draw = ImageDraw.Draw(img)
    cx = width // 2
    draw.polygon(
        [
            (cx - 50, 50),
            (cx - 100, 65),
            (cx - 160, 120),
            (cx - 130, 165),
            (cx - 90, 130),
            (cx - 90, 350),
            (cx + 90, 350),
            (cx + 90, 130),
            (cx + 130, 165),
            (cx + 160, 120),
            (cx + 100, 65),
            (cx + 50, 50),
        ],
        fill=(200, 35, 45),
    )
    draw.rectangle([cx - 45, 135, cx + 45, 155], fill=(255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture()
def client(tmp_path: Path) -> TestClient:
    settings = Settings(
        base_dir=tmp_path,
        uv_texture_size=512,
        thumbnail_size=128,
        enable_rembg=False,
    )
    return TestClient(create_app(settings))


def test_health_endpoint(client: TestClient) -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["storage_backend"] == "local"
    assert body["enable_rembg"] is False
    assert body["supported_templates"] == ["crewneck", "oversized", "longsleeve"]
    assert body["garment_count"] == 0


def test_upload_uv_projection_webp_catalog_and_delete(client: TestClient) -> None:
    png_bytes = _make_sample_tee_png()
    res = client.post(
        "/api/merchants/garments/upload",
        data={"name": "Crimson Stripe Tee", "template_id": "crewneck"},
        files={"front_image": ("crimson.png", png_bytes, "image/png")},
    )
    assert res.status_code == 201
    created = res.json()
    assert created["name"] == "Crimson Stripe Tee"
    assert created["template_id"] == "crewneck"
    assert created["width"] == 512
    assert created["height"] == 512
    assert created["texture_url"].endswith("/albedo.webp")
    assert created["thumbnail_url"].endswith("/thumb.webp")
    assert created["dominant_color"].startswith("#")

    # Verify generated WebP files are served and decode cleanly at expected dimensions
    tex_res = client.get(created["texture_url"])
    assert tex_res.status_code == 200
    with Image.open(io.BytesIO(tex_res.content)) as uv_img:
        assert uv_img.format == "WEBP"
        assert uv_img.size == (512, 512)

    thumb_res = client.get(created["thumbnail_url"])
    assert thumb_res.status_code == 200
    with Image.open(io.BytesIO(thumb_res.content)) as thumb_img:
        assert thumb_img.format == "WEBP"
        assert thumb_img.size == (128, 128)

    # Verify catalog listing contains uploaded garment
    list_res = client.get("/api/garments")
    assert list_res.status_code == 200
    items = list_res.json()
    assert len(items) == 1
    assert items[0]["id"] == created["id"]

    # Verify clean deletion removes catalog entry and static files
    del_res = client.delete(f"/api/garments/{created['id']}")
    assert del_res.status_code == 200
    assert client.get("/api/garments").json() == []
    assert client.get(created["texture_url"]).status_code == 404


def test_upload_with_optional_back_image(client: TestClient) -> None:
    front_bytes = _make_sample_tee_png()
    back_bytes = _make_sample_tee_png()
    res = client.post(
        "/api/merchants/garments/upload",
        data={"name": "Front Back Tee", "template_id": "oversized"},
        files={
            "front_image": ("front.png", front_bytes, "image/png"),
            "back_image": ("back.png", back_bytes, "image/png"),
        },
    )
    assert res.status_code == 201
    assert res.json()["template_id"] == "oversized"


def test_invalid_mime_type_and_corrupt_image_rejection(client: TestClient) -> None:
    bad_mime = client.post(
        "/api/merchants/garments/upload",
        data={"name": "Bad File", "template_id": "crewneck"},
        files={"front_image": ("notes.txt", b"hello", "text/plain")},
    )
    assert bad_mime.status_code == 400

    bad_bytes = client.post(
        "/api/merchants/garments/upload",
        data={"name": "Corrupt PNG", "template_id": "crewneck"},
        files={"front_image": ("broken.png", b"not-a-real-png", "image/png")},
    )
    assert bad_bytes.status_code == 400

    missing_del = client.delete("/api/garments/nonexistent")
    assert missing_del.status_code == 404

