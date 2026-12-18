from __future__ import annotations

import io
from dataclasses import dataclass
import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError
from ..config import TemplateId

MAX_SOURCE_DIMENSION = 4096


@dataclass(frozen=True)
class ProcessedGarmentAssets:
    texture_webp: bytes
    thumbnail_webp: bytes
    dominant_color: str
    width: int
    height: int


def decode_rgba_image(raw_bytes: bytes) -> np.ndarray:
    """Safely decodes an uploaded image into an RGBA uint8 numpy array with EXIF orientation applied."""
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img = ImageOps.exif_transpose(img)
            if img.width <= 0 or img.height <= 0:
                raise ValueError("Image has empty dimensions")
            if max(img.width, img.height) > MAX_SOURCE_DIMENSION:
                img.thumbnail((MAX_SOURCE_DIMENSION, MAX_SOURCE_DIMENSION), Image.Resampling.LANCZOS)
            rgba = img.convert("RGBA")
            return np.asarray(rgba, dtype=np.uint8)
    except UnidentifiedImageError as exc:
        raise ValueError("Uploaded file is not a valid image") from exc


def extract_foreground_mask(rgba: np.ndarray, enable_rembg: bool = False) -> np.ndarray:
    """
    Returns a clean uint8 alpha mask (0..255) isolating the garment from its background.
    Uses existing alpha if transparent, optional rembg if enabled & installed,
    otherwise OpenCV border-connected background distance + GrabCut refinement.
    """
    alpha = rgba[:, :, 3]
    if int(np.min(alpha)) < 245 and int(np.max(alpha)) > 20:
        # Image already contains a meaningful transparency mask
        return alpha.copy()

    if enable_rembg:
        try:
            from rembg import remove  # type: ignore[import-not-found]

            pil_in = Image.fromarray(rgba)
            pil_out = remove(pil_in)
            out_arr = np.asarray(pil_out.convert("RGBA"), dtype=np.uint8)
            return out_arr[:, :, 3]
        except Exception:
            # Fall back to OpenCV pipeline cleanly if rembg package/model is unavailable
            pass

    rgb = rgba[:, :, :3]
    h, w = rgb.shape[:2]

    # Work at bounded resolution for fast deterministic background segmentation
    max_dim = 512
    scale = min(1.0, max_dim / max(h, w))
    work_w = max(16, int(round(w * scale)))
    work_h = max(16, int(round(h * scale)))
    small = cv2.resize(rgb, (work_w, work_h), interpolation=cv2.INTER_AREA)

    # Sample border pixels to estimate backdrop color distribution in CIE Lab
    lab = cv2.cvtColor(small, cv2.COLOR_RGB2LAB).astype(np.float32)
    border_pixels = np.concatenate(
        [
            lab[0, :, :],
            lab[-1, :, :],
            lab[:, 0, :],
            lab[:, -1, :],
        ],
        axis=0,
    )
    bg_median = np.median(border_pixels, axis=0)
    dist = np.linalg.norm(lab - bg_median, axis=2)

    fg_seed = dist > 16.0
    bg_seed = dist < 8.5

    # Seed GrabCut trimap: obvious background on image border, probable foreground inside
    trimap = np.full((work_h, work_w), cv2.GC_PR_BGD, dtype=np.uint8)
    trimap[dist > 11.0] = cv2.GC_PR_FGD
    trimap[fg_seed] = cv2.GC_FGD
    trimap[bg_seed] = cv2.GC_BGD
    trimap[0:2, :] = cv2.GC_BGD
    trimap[-2:, :] = cv2.GC_BGD
    trimap[:, 0:2] = cv2.GC_BGD
    trimap[:, -2:] = cv2.GC_BGD

    if np.any(trimap == cv2.GC_FGD) and np.any(trimap == cv2.GC_BGD):
        bg_model = np.zeros((1, 65), np.float64)
        fg_model = np.zeros((1, 65), np.float64)
        try:
            cv2.grabCut(small, trimap, None, bg_model, fg_model, 3, cv2.GC_INIT_WITH_MASK)
            mask_small = np.where(
                (trimap == cv2.GC_FGD) | (trimap == cv2.GC_PR_FGD),
                255,
                0,
            ).astype(np.uint8)
        except cv2.error:
            mask_small = np.where(dist > 12.0, 255, 0).astype(np.uint8)
    else:
        mask_small = np.where(dist > 12.0, 255, 0).astype(np.uint8)

    # Keep largest connected component to drop stray background specks
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(mask_small, connectivity=8)
    if num_labels > 1:
        areas = stats[1:, cv2.CC_STAT_AREA]
        largest_label = 1 + int(np.argmax(areas))
        if int(areas[largest_label - 1]) > 0.02 * work_w * work_h:
            mask_small = np.where(labels == largest_label, 255, 0).astype(np.uint8)
        else:
            mask_small.fill(255)
    elif int(np.sum(mask_small > 128)) == 0:
        mask_small.fill(255)

    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    mask_small = cv2.morphologyEx(mask_small, cv2.MORPH_CLOSE, kernel, iterations=2)
    mask_full = cv2.resize(mask_small, (w, h), interpolation=cv2.INTER_LINEAR)
    return cv2.GaussianBlur(mask_full, (3, 3), 0)


def extract_torso_crop(rgba: np.ndarray, mask: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """
    Crops cleanly around the central garment torso (separating outstretched flat-lay sleeves
    from the chest/hem region) so graphics and proportions map accurately onto the UV torso band.
    """
    ys, xs = np.where(mask > 96)
    if len(xs) == 0 or len(ys) == 0:
        return rgba, mask

    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    crop_rgba = rgba[y0:y1, x0:x1]
    crop_mask = mask[y0:y1, x0:x1]

    ch, cw = crop_mask.shape
    if ch < 24 or cw < 24:
        return crop_rgba, crop_mask

    # Lower torso rows (55%..88% height) reveal true torso chest/waist width without sleeves
    row_widths: list[tuple[int, int]] = []
    for row in range(int(ch * 0.55), int(ch * 0.88)):
        cols = np.where(crop_mask[row] > 128)[0]
        if len(cols) >= 8:
            row_widths.append((int(cols[0]), int(cols[-1])))

    if row_widths:
        torso_left = int(np.median([pair[0] for pair in row_widths]))
        torso_right = int(np.median([pair[1] for pair in row_widths])) + 1
        # Include slight shoulder/armhole transition margin (+4% on each side)
        pad = max(2, int((torso_right - torso_left) * 0.04))
        tx0 = max(0, torso_left - pad)
        tx1 = min(cw, torso_right + pad)
        if tx1 - tx0 >= int(cw * 0.28):
            crop_rgba = crop_rgba[:, tx0:tx1]
            crop_mask = crop_mask[:, tx0:tx1]

    return crop_rgba, crop_mask


def compute_dominant_color(rgb: np.ndarray, mask: np.ndarray) -> tuple[int, int, int]:
    """Samples median foreground fabric color from lower-mid torso pixels (avoids chest print skew)."""
    h, w = mask.shape
    sample_mask = mask.copy()
    sample_mask[: int(h * 0.45), :] = 0
    sample_mask[int(h * 0.92) :, :] = 0
    fg_pixels = rgb[sample_mask > 140]
    if len(fg_pixels) < 16:
        fg_pixels = rgb[mask > 128]
    if len(fg_pixels) == 0:
        return (56, 102, 178)
    med = np.median(fg_pixels, axis=0)
    return (int(med[0]), int(med[1]), int(med[2]))


def enhance_flat_lay_lighting(rgb: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """
    Applies gentle luminance flattening and micro-contrast enhancement so baked camera shadows
    soften before Three.js real-time lights shade the 3D garment.
    """
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)

    # Blend subtle CLAHE on L channel (keeping prints crisp without altering fabric hue)
    clahe = cv2.createCLAHE(clipLimit=1.4, tileGridSize=(8, 8))
    l_clahe = clahe.apply(l_chan)
    l_out = cv2.addWeighted(l_chan, 0.72, l_clahe, 0.28, 0)

    # Subtle radial vignette normalization where shadows drop at fabric edges
    fg = mask > 128
    if np.any(fg):
        median_l = float(np.median(l_out[fg]))
        blur_l = cv2.GaussianBlur(l_out.astype(np.float32), (0, 0), sigmaX=max(8.0, rgb.shape[1] * 0.14))
        diff = (median_l - blur_l) * 0.22
        l_adjusted = np.clip(l_out.astype(np.float32) + diff, 0, 255).astype(np.uint8)
        l_out = np.where(fg, l_adjusted, l_out)

    merged = cv2.merge([l_out, a_chan, b_chan])
    return cv2.cvtColor(merged, cv2.COLOR_LAB2RGB)


def _paint_fabric_base(size: int, base_rgb: tuple[int, int, int]) -> np.ndarray:
    """Creates a subtle cotton-knit textured canvas matching the garment base color."""
    canvas = np.zeros((size, size, 3), dtype=np.float32)
    canvas[:, :, 0] = base_rgb[0]
    canvas[:, :, 1] = base_rgb[1]
    canvas[:, :, 2] = base_rgb[2]

    rng = np.random.default_rng(42)
    grain = rng.normal(0.0, 2.2, size=(size, size, 1)).astype(np.float32)
    canvas = np.clip(canvas + grain, 0, 255)
    return canvas.astype(np.uint8)


def _project_torso_panel(
    panel_rgba: np.ndarray,
    panel_mask: np.ndarray,
    target_w: int,
    target_h: int,
    base_rgb: tuple[int, int, int],
) -> np.ndarray:
    """
    Projects a cropped torso panel into target_w x target_h with soft edge bleed/dilation
    so curved chest and armhole UVs show zero harsh background fringes.
    """
    rgb_clean = enhance_flat_lay_lighting(panel_rgba[:, :, :3], panel_mask)

    # Dilate foreground RGB outward by 8px to bleed fabric color past masked boundary
    bg_filled = np.full_like(rgb_clean, base_rgb, dtype=np.uint8)
    alpha_f = (panel_mask.astype(np.float32) / 255.0)[:, :, None]
    composited = (rgb_clean * alpha_f + bg_filled * (1.0 - alpha_f)).astype(np.uint8)

    resized = cv2.resize(composited, (target_w, target_h), interpolation=cv2.INTER_AREA)
    resized_alpha = cv2.resize(panel_mask, (target_w, target_h), interpolation=cv2.INTER_LINEAR)

    # Feather horizontal side borders smoothly into the base fabric canvas
    feather_px = max(6, int(target_w * 0.08))
    x_fade = np.ones(target_w, dtype=np.float32)
    ramp = np.linspace(0.0, 1.0, feather_px, dtype=np.float32)
    x_fade[:feather_px] = ramp
    x_fade[-feather_px:] = ramp[::-1]
    blend_alpha = (resized_alpha.astype(np.float32) / 255.0) * x_fade[None, :]
    blend_alpha = np.clip(blend_alpha * 1.15, 0.0, 1.0)[:, :, None]

    base_patch = np.full_like(resized, base_rgb, dtype=np.float32)
    blended = resized.astype(np.float32) * blend_alpha + base_patch * (1.0 - blend_alpha)
    return np.clip(blended, 0, 255).astype(np.uint8)


def project_garment_to_uv_assets(
    front_bytes: bytes,
    template_id: TemplateId,
    back_bytes: bytes | None = None,
    *,
    uv_size: int = 1024,
    thumb_size: int = 256,
    enable_rembg: bool = False,
) -> ProcessedGarmentAssets:
    """
    Converts merchant flat-lay garment images into an albedo WebP UV texture aligned to
    garmentBuilder.ts cylindrical UVs (front panel centered on u in [0.25, 0.75], v in [0, 1])
    plus a square thumbnail preview.
    """
    _ = template_id  # Reserved for per-template neck/hem UV fine-tuning
    front_rgba = decode_rgba_image(front_bytes)
    front_mask = extract_foreground_mask(front_rgba, enable_rembg=enable_rembg)
    torso_rgba, torso_mask = extract_torso_crop(front_rgba, front_mask)
    dominant_rgb = compute_dominant_color(torso_rgba[:, :, :3], torso_mask)

    uv_canvas = _paint_fabric_base(uv_size, dominant_rgb)

    # Front panel maps onto u in [0.25, 0.75] (columns uv_size*0.25 .. uv_size*0.75)
    front_w = uv_size // 2
    front_x0 = uv_size // 4
    front_panel = _project_torso_panel(torso_rgba, torso_mask, front_w, uv_size, dominant_rgb)
    uv_canvas[:, front_x0 : front_x0 + front_w] = front_panel

    # If optional back image is provided, split onto u in [0.75, 1.0] and [0.0, 0.25]
    if back_bytes:
        back_rgba = decode_rgba_image(back_bytes)
        back_mask = extract_foreground_mask(back_rgba, enable_rembg=enable_rembg)
        b_torso_rgba, b_torso_mask = extract_torso_crop(back_rgba, back_mask)
        back_panel = _project_torso_panel(b_torso_rgba, b_torso_mask, front_w, uv_size, dominant_rgb)
        half_back = front_w // 2
        # Left half of back texture maps onto u in [0.75, 1.0], right half onto [0.0, 0.25]
        uv_canvas[:, front_x0 + front_w :] = back_panel[:, :half_back]
        uv_canvas[:, :half_back] = back_panel[:, half_back : half_back * 2]

    # Subtle side seam and bottom twin-needle stitch accent matching procedural UVs
    uv_canvas[-max(6, uv_size // 64) :, :, :] = np.clip(
        uv_canvas[-max(6, uv_size // 64) :, :, :].astype(np.int16) - 14, 0, 255
    ).astype(np.uint8)

    uv_pil = Image.fromarray(uv_canvas)
    tex_buf = io.BytesIO()
    uv_pil.save(tex_buf, format="WEBP", quality=85, method=4)

    # Thumbnail renders the crisp extracted front garment over a clean studio card backdrop
    thumb_canvas = Image.new("RGB", (thumb_size, thumb_size), (17, 24, 39))
    fg_pil = Image.fromarray(front_rgba[:, :, :3])
    fg_alpha = Image.fromarray(front_mask)
    fg_rgba_clean = Image.merge("RGBA", (*fg_pil.split(), fg_alpha))
    bbox = fg_alpha.getbbox()
    if bbox:
        fg_rgba_clean = fg_rgba_clean.crop(bbox)
    fg_rgba_clean.thumbnail((int(thumb_size * 0.84), int(thumb_size * 0.84)), Image.Resampling.LANCZOS)
    ox = (thumb_size - fg_rgba_clean.width) // 2
    oy = (thumb_size - fg_rgba_clean.height) // 2
    thumb_canvas.paste(fg_rgba_clean, (ox, oy), fg_rgba_clean)

    thumb_buf = io.BytesIO()
    thumb_canvas.save(thumb_buf, format="WEBP", quality=82)

    hex_color = f"#{dominant_rgb[0]:02x}{dominant_rgb[1]:02x}{dominant_rgb[2]:02x}"
    return ProcessedGarmentAssets(
        texture_webp=tex_buf.getvalue(),
        thumbnail_webp=thumb_buf.getvalue(),
        dominant_color=hex_color,
        width=uv_size,
        height=uv_size,
    )
