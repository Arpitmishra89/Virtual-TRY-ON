# Architecture — Live AR Virtual Try-On

This document describes the modular browser architecture defined in `AGENTS.md` and accurately tracks what is **Implemented**, **Planned**, **Tested**, and **Not Tested** at the current milestone.

## Module Boundaries

The application separates responsibilities across distinct layers so MediaPipe pose/segmentation inference and Three.js rendering remain independent of React component re-renders:

| Layer | Directory / File | Responsibility | Status |
|---|---|---|---|
| **Input Layer** | `frontend/src/input/webcamService.ts` | `getUserMedia` acquisition (`1280×720` ideal with `640×480` fallback), permission/device error classification, disconnect detection, and `MediaStreamTrack` cleanup. | **Implemented** |
| **Vision Layer** | `frontend/src/vision/config.ts`, `poseService.ts`, `segmenterService.ts` | `PoseLandmarker` (`VIDEO`, Lite, `GPU -> CPU` fallback) + lazy-loaded `ImageSegmenter` (`selfie_multiclass_256x256.tflite`, throttled stride `2`, iOS Safari `#6142` CPU safeguard, immediate `result.close()`, zero `getImageData()`). | **Implemented** |
| **Tracking Layer** | `frontend/src/tracking/landmarkMapper.ts`, `frontend/src/tracking/oneEuroFilter.ts` | Coordinate conversion (`normalized -> mirrored -> NDC -> Three.js plane z=0`), calibrated `worldLandmarks` depth mapping, anatomical sanity guards, and independent 1D/3D One Euro Filters. | **Implemented** |
| **Geometry & Rig Layer** | `frontend/src/geometry/garmentTemplates.ts`, `garmentTexture.ts`, `garmentBuilder.ts`, `glbGarmentLoader.ts` | Parametric T-shirt templates (`crewneck`, `oversized`, `longsleeve`), procedural knit/graphic `CanvasTexture`s, rigged 10-bone `THREE.SkinnedMesh` (`renderOrder = 1`), and optional drop-in Draco `.glb` loader (`/models/{templateId}.glb`). | **Implemented** |
| **Rendering & Occlusion Layer** | `frontend/src/rendering/garmentPlacement.ts`, `poseRigSolver.ts`, `occlusionManager.ts`, `foregroundCompositor.ts`, `landmarkOverlay.ts`, `tryOnRenderer.ts` | Transparent `WebGLRenderer`, shoulder-based anchoring + yaw/scaling, `PoseRigSolver`, `OcclusionManager` depth-proxy capsules (`renderOrder = 0`, 3-frame hysteresis), and `ForegroundCompositor` (`WebGLRenderTarget` + 3-frame mask ring buffer + premultiplied GLSL sigmoid alpha pass). | **Implemented** |
| **UI Layer** | `frontend/src/components/` (`TryOnViewport.tsx`, `TemplateSelector.tsx`, `DebugHud.tsx`, `CameraControls.tsx`, `ErrorBanner.tsx`) | Aspect-locked stage, template switcher, throttled (`~4 Hz`) telemetry HUD, One Euro tuning sliders, and toggles for `10-Bone Rig`, `Depth Occlusion`, `Proxy Capsules`, `Skin/Hair Seg`, and `Mask Preview`. | **Implemented** |
| **Merchant Pipeline** | `backend/` (FastAPI) | Merchant flat-lay photo-to-UV projection and garment catalog API. | **Planned (Phase 5)** |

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
| Unit tests (`npm run test`) | **Tested & Passing (55/55)** | Vitest (`jsdom`): `webcamService.test.ts` (7), `poseService.test.ts` (8), `segmenterService.test.ts` (3), `landmarkMapper.test.ts` (7), `oneEuroFilter.test.ts` (5), `garmentBuilder.test.ts` (5), `garmentPlacement.test.ts` (6), `occlusionManager.test.ts` (3), `foregroundCompositor.test.ts` (2), `poseRigSolver.test.ts` (5), `tryOnRenderer.test.ts` (4). |
| Production build (`npm run build`) | **Tested & Passing** | `tsc -b && vite build` succeeded cleanly. |
| Live webcam segmentation + occlusion test | **Not tested** | Requires live browser verification with physical webcam + network access to `selfie_multiclass_256x256.tflite`. |

## Known Limitations (Phase 4)

- `selfie_multiclass_256x256.tflite` operates at `256×256` resolution; fine hair strands or thin fingers may exhibit minor softness at edges despite temporal ring-buffer smoothing.
- Single-camera `PoseLandmarker` Lite cannot reliably reconstruct full `180°` back-facing poses when facial landmarks disappear.
