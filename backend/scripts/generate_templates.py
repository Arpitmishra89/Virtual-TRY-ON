"""Generates reference 2D UV guide masks and sample flat-lay garment images."""

from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
TEMPLATES_DIR = ROOT / "assets" / "templates"
SAMPLES_DIR = ROOT / "assets" / "samples"


def generate_uv_guides(size: int = 1024) -> None:
    TEMPLATES_DIR.mkdir(parents=True, exist_ok=True)
    specs = {
        "crewneck_uv_guide.png": ((30, 64, 175), "CREWNECK UV GUIDE"),
        "oversized_uv_guide.png": ((31, 41, 55), "OVERSIZED UV GUIDE"),
        "longsleeve_uv_guide.png": ((15, 118, 110), "LONGSLEEVE UV GUIDE"),
    }

    for filename, (rgb, label) in specs.items():
        img = Image.new("RGB", (size, size), (15, 23, 42))
        draw = ImageDraw.Draw(img)

        # Back halves: u in [0, 0.25] and [0.75, 1.0]
        back_fill = tuple(max(0, c - 18) for c in rgb)
        draw.rectangle([0, 0, size // 4, size], fill=back_fill, outline=(100, 116, 139), width=2)
        draw.rectangle([size * 3 // 4, 0, size, size], fill=back_fill, outline=(100, 116, 139), width=2)

        # Front torso panel: u in [0.25, 0.75]
        draw.rectangle([size // 4, 0, size * 3 // 4, size], fill=rgb, outline=(56, 189, 248), width=3)
        draw.line([(size // 2, 0), (size // 2, size)], fill=(125, 211, 252), width=2)

        # Collar & hem zones
        draw.rectangle([size // 4, 0, size * 3 // 4, int(size * 0.09)], outline=(248, 250, 252), width=2)
        draw.rectangle([size // 4, int(size * 0.96), size * 3 // 4, size], outline=(248, 250, 252), width=2)

        draw.text((size // 2 - 70, size // 2 - 12), label, fill=(248, 250, 252))
        draw.text((40, size // 2 - 12), "BACK R", fill=(203, 213, 225))
        draw.text((size * 3 // 4 + 40, size // 2 - 12), "BACK L", fill=(203, 213, 225))

        img.save(TEMPLATES_DIR / filename, format="PNG")


def generate_sample_flat_lays(size: int = 768) -> None:
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    samples = [
        ("sample_graphic_tee.png", (220, 38, 38), (254, 242, 242), "LIVE AR"),
        ("sample_forest_tee.png", (21, 128, 61), (220, 252, 231), "STUDIO"),
        ("sample_charcoal_tee.png", (39, 39, 42), (56, 189, 248), "MINIMAL"),
    ]

    for filename, shirt_rgb, accent_rgb, caption in samples:
        img = Image.new("RGB", (size, size), (244, 246, 248))
        draw = ImageDraw.Draw(img)

        # Flat-lay T-shirt silhouette with extended short sleeves
        cx = size // 2
        poly = [
            (cx - 90, 95),
            (cx - 190, 120),
            (cx - 305, 230),
            (cx - 245, 315),
            (cx - 175, 255),
            (cx - 175, 675),
            (cx + 175, 675),
            (cx + 175, 255),
            (cx + 245, 315),
            (cx + 305, 230),
            (cx + 190, 120),
            (cx + 90, 95),
            (cx + 55, 138),
            (cx, 152),
            (cx - 55, 138),
        ]
        draw.polygon(poly, fill=shirt_rgb)

        # Chest graphic stripe & emblem
        draw.rectangle([cx - 105, 255, cx + 105, 285], fill=accent_rgb)
        draw.rectangle([cx - 70, 300, cx + 70, 312], fill=accent_rgb)
        draw.text((cx - 24, 330), caption, fill=accent_rgb)

        img.save(SAMPLES_DIR / filename, format="PNG")


if __name__ == "__main__":
    generate_uv_guides()
    generate_sample_flat_lays()
    print(f"Generated UV guides in {TEMPLATES_DIR} and sample garments in {SAMPLES_DIR}")

