# Architecture — Live AR Virtual Try-On

This document describes the modular browser architecture defined in `AGENTS.md` and accurately tracks what is **Implemented**, **Planned**, **Tested**, and **Not Tested** at the current milestone.

## Module Boundaries

The application separates responsibilities across distinct layers so MediaPipe pose/segmentation inference and Three.js rendering remain independent of React component re-renders:

| Layer | Directory / File | Responsibility | Status |
|---|---|---|---|
| **Input Layer** | `frontend/src/input/webcamService.ts` | `getUserMedia` acquisition (`1280×720` ideal with `640×480` fallback), permission/device error classification, disconnect detection, and `MediaStreamTrack` cleanup. | **Implemented** |
| **Vision Layer** | `frontend/src/vision/config.ts`, `poseService.ts`, `segmenterService.ts`, `tierManager.ts` | `PoseLandmarker` (`VIDEO`, selectable `Full`/`Lite`, `GPU -> CPU` fallback), lazy-loaded `ImageSegmenter` (`selfie_multiclass_256x256.tflite`, adaptive stride `2`/`3`/off, iOS Safari `#6142` CPU safeguard), and 10-cycle `QualityTierManager` profiling (`high`/`balanced`/`low`). | **Implemented** |
| **Tracking Layer** | `frontend/src/tracking/landmarkMapper.ts`, `frontend/src/tracking/oneEuroFilter.ts` | Coordinate conversion (`normalized -> mirrored -> NDC -> Three.js plane z=0`), calibrated `worldLandmarks` depth mapping, anatomical sanity guards, and independent 1D/3D One Euro Filters. | **Implemented** |
| **Fitting Engine** | `frontend/src/fitting/` (`types.ts`, `bodyMeasurements.ts`, `bodyProfileEstimator.ts`, `fitPresets.ts`, `fitSolver.ts`, `garmentConstraints.ts`, `deformationSolver.ts`, `fittingManager.ts`) | Dedicated body-proportion fitting engine: estimates 8 relative body metrics, stabilizes `BodyProfile`, solves non-uniform `slim / regular / relaxed / oversized` eases + per-template constraints, and outputs pose-dependent 10-bone adjustments (`FittingResult`). | **Implemented** |
| **Geometry & Rig Layer** | `frontend/src/geometry/garmentTemplates.ts`, `garmentTexture.ts`, `garmentBuilder.ts`, `glbGarmentLoader.ts` | Parametric T-shirt templates (`crewneck`, `oversized`, `longsleeve`), tiled knit `normalMap` + collar AO shading, `MeshPhysicalMaterial` cotton sheen, runtime WebP texture swapping (`applyGarmentMaterialTexture`), rigged 10-bone `THREE.SkinnedMesh`, and drop-in Draco `.glb` auto-skinner. | **Implemented** |
| **Rendering & Occlusion Layer** | `frontend/src/rendering/ambientLightEstimator.ts`, `garmentPlacement.ts`, `poseRigSolver.ts`, `occlusionManager.ts`, `foregroundCompositor.ts`, `landmarkOverlay.ts`, `tryOnRenderer.ts` | Transparent `WebGLRenderer` with `RoomEnvironment` IBL, `ACESFilmicToneMapping`, dynamic DPR cap (`1.0`–`1.5`), `MAX_CUSTOM_TEXTURES=8` LRU texture eviction, `500 ms` ambient exposure + key-light quadrant tracking, `PoseRigSolver`, `OcclusionManager`, and `ForegroundCompositor` (`1.25 px` edge feather + subtle webcam grain). | **Implemented** |
| **UI Layer** | `frontend/src/components/` (`TryOnViewport.tsx`, `TemplateSelector.tsx`, `MerchantUploadDrawer.tsx`, `DebugHud.tsx`, `CameraControls.tsx`, `ErrorBanner.tsx`) | Aspect-locked stage, template & merchant garment carousel, `Slim / Regular / Relaxed` fit controls, browser-local PNG `Snap Look` export, flat-lay Photo-to-UV upload drawer, throttled (`~4 Hz`) telemetry HUD, One Euro sliders, and debug toggles. | **Implemented** |
| **Merchant Pipeline** | `backend/app/` (`main.py`, `config.py`, `storage.py`, `services/uv_pipeline.py`) | FastAPI service handling merchant flat-lay upload validation, OpenCV/optional-`rembg` masking, shadow flattening, cylindrical UV projection (`1024×1024` WebP), thumbnails, and `StorageAdapter` catalog persistence. | **Implemented** |

## Phase 4 Multi-Layer Occlusion Pipeline

1. **Pass 1 — Depth-Proxy Capsules + Rigged Garment (`renderTarget`)**:
   - `OcclusionManager` renders `Neck`, `Head`, `UpperArm`, and `Forearm` (`3`-frame hysteresis) proxies (`colorWrite: false, depthWrite: true`) at `renderOrder = 0`.
   - The `SkinnedMesh` garment renders at `renderOrder = 1` into `ForegroundCompositor.renderTarget`, discarding pixels occluded by closer clothed limbs or neck.
2. **Pass 2 — GLSL Foreground Preservation (`ForegroundCompositor`)**:
   - `SegmenterService` runs every `2nd` new video frame and packs `hair (1)`, `body-skin (2)`, `face-skin (3)`, and `clothes (4)` confidence channels into a preallocated `256×256×4` `Uint8Array` (calling `result.close()` immediately).
   - `ForegroundCompositor` maintains a **3-frame temporal `DataTexture` ring buffer**, applies a 5-tap UV feather + steep sigmoid (`1.0 / (1.0 + exp(-12.0 * (fgConf - 0.5)))`) on `max(hair, body-skin, face-skin)`, and modulates premultiplied `garment.rgba` directly over the native `<video>` feed.
3. **Pass 3 — Unmasked Debug Overlays (`overlayScene`)**:
   - `LandmarkOverlay` (33 points), `SkeletonHelper` (`10-Bone Rig`), and calibration cube render into `overlayScene` after the composite pass so debug visuals stay visible on top.

## Verification & Test Status

| Check | Status | Notes |
|---|---|---|
| TypeScript check (`npx tsc --noEmit`) | **Tested & Passing** | Strict mode enabled (`strict: true`), 0 errors. |
| Frontend unit tests (`npm run test`) | **Tested & Passing (69/69)** | Vitest (`jsdom`, `16` test files): `webcamService` (7), `poseService` (8), `segmenterService` (3), `tierManager` (3), `landmarkMapper` (7), `oneEuroFilter` (5), `fittingEngine` (4), `garmentBuilder` (6), `glbGarmentLoader` (1), `garmentPlacement` (6), `occlusionManager` (3), `foregroundCompositor` (2), `ambientLightEstimator` (3), `poseRigSolver` (6), `tryOnRenderer` (4), `AppTryOnFlow` (1). |
| Frontend production build (`npm run build`) | **Tested & Passing** | `tsc -b && vite build` with manual vendor chunking (`three-vendor`, `mediapipe-vendor`, `ui-vendor`). |
| Backend integration tests (`pytest`) | **Tested & Passing (4/4)** | FastAPI `TestClient`: `/api/health`, merchant upload UV WebP generation/dimensions, optional `back_image`, invalid upload rejection, catalog listing, and deletion. |
| Live browser upload + AR try-on verification | **Not tested** | Requires live browser verification against local FastAPI + Vite dev servers. |

## Known Limitations (Phase 4)

- `selfie_multiclass_256x256.tflite` operates at `256×256` resolution; fine hair strands or thin fingers may exhibit minor softness at edges despite temporal ring-buffer smoothing.
- Single-camera `PoseLandmarker` Lite cannot reliably reconstruct full `180°` back-facing poses when facial landmarks disappear.
