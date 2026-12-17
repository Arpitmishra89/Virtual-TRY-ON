# Architecture — Live AR Virtual Try-On

This document describes the modular browser architecture defined in `AGENTS.md` and accurately tracks what is **Implemented**, **Planned**, **Tested**, and **Not Tested** at the current milestone.

## Module Boundaries

The application separates responsibilities across distinct layers so MediaPipe pose inference and Three.js rendering remain independent of React component re-renders:

| Layer | Directory / File | Responsibility | Status |
|---|---|---|---|
| **Input Layer** | `frontend/src/input/webcamService.ts` | `getUserMedia` acquisition (`1280×720` ideal with `640×480` fallback), permission/device error classification, disconnect detection, and `MediaStreamTrack` cleanup. | **Implemented** |
| **Vision Layer** | `frontend/src/vision/config.ts`, `frontend/src/vision/poseService.ts` | `PoseLandmarker` initialization (`runningMode: "VIDEO"`, `numPoses: 1`, Lite model), GPU delegate with controlled CPU fallback, `video.currentTime` frame-change gating, monotonic timestamps, and disposal. | **Implemented** |
| **Tracking Layer** | `frontend/src/tracking/landmarkMapper.ts`, `frontend/src/tracking/oneEuroFilter.ts` | Coordinate conversion (`normalized -> mirrored -> NDC -> Three.js plane z=0`), visibility checks, and independent 1D/3D One Euro Filters (`minCutoff`, `beta`, `dCutoff`) with dt clamping and reset. | **Implemented** |
| **Geometry Layer** | `frontend/src/geometry/garmentTemplates.ts`, `garmentTexture.ts`, `garmentBuilder.ts` | Parametric T-shirt templates (`crewneck`, `oversized`, `longsleeve`), procedural knit/graphic `CanvasTexture`s, and static procedural torso + collar + sleeve `BufferGeometry` meshes with outward CCW normals and UVs. | **Implemented (Static Phase 2)** |
| **Garment Rig Layer** | `frontend/src/geometry/`, `frontend/src/rendering/` | 10-bone skeleton (`Root`, `Spine`, `Chest`, `Neck`, `Left/RightShoulder`, `UpperArm`, `Forearm`) and vertex skinning weights for sleeve/arm deformation. | **Planned (Phase 3)** |
| **Rendering Layer** | `frontend/src/rendering/garmentPlacement.ts`, `landmarkOverlay.ts`, `tryOnRenderer.ts` | Transparent Three.js `WebGLRenderer`, shoulder-based garment anchoring & scaling, preallocated 33-point landmark overlay, template caching, `webglcontextlost` recovery, and full disposal. | **Implemented** |
| **UI Layer** | `frontend/src/components/` (`TryOnViewport.tsx`, `TemplateSelector.tsx`, `DebugHud.tsx`, `CameraControls.tsx`, `ErrorBanner.tsx`) | Aspect-locked stage, template switcher, throttled (`~4 Hz`) telemetry HUD, One Euro tuning sliders, and error display. | **Implemented** |

## Phase 2 Placement & Scaling (`garmentPlacement.ts`)

1. **Shoulder Anchor & Orientation**:
   - Uses smoothed landmarks `11` (Left Shoulder) and `12` (Right Shoulder), ordered screen-left to screen-right so `rollZ = atan2(dy, dx)` stays upright regardless of horizontal mirror mode.
   - Positions the garment's local shoulder line (`torsoLength * shoulderAnchorYRatio`) directly onto the midpoint of shoulders `11` and `12` under `rollZ`.
2. **Body-Relative Scaling & Hip Fallback**:
   - `scaleX = (shoulderWidth * 1.32) / spec.torsoWidth`
   - When hips (`23`, `24`) are visible, `torsoHeight` is measured from shoulder midpoint to hip midpoint (clamped to `[1.1, 1.85] × shoulderWidth`).
   - When hips are cropped out of frame, `torsoHeight` falls back to `1.38 × shoulderWidth`.
   - `scaleY = (torsoHeight * 1.12) / spec.torsoLength`, `scaleZ = scaleX`.
3. **Template Caching**:
   - `TryOnRenderer` caches built `ProceduralGarmentResult` groups by `GarmentTemplateId` and swaps visibility on template changes without rebuilding geometries or recreating the `WebGLRenderer`.

## Verification & Test Status

| Check | Status | Notes |
|---|---|---|
| TypeScript check (`npx tsc --noEmit`) | **Tested & Passing** | Strict mode enabled (`strict: true`), 0 errors. |
| Unit tests (`npm run test`) | **Tested & Passing (37/37)** | Vitest (`jsdom`): `webcamService.test.ts` (7), `poseService.test.ts` (7), `landmarkMapper.test.ts` (6), `oneEuroFilter.test.ts` (5), `garmentBuilder.test.ts` (5), `garmentPlacement.test.ts` (3), `tryOnRenderer.test.ts` (4). |
| Production build (`npm run build`) | **Tested & Passing** | `tsc -b && vite build` succeeded cleanly. |
| Live webcam garment overlay test | **Not tested** | Requires live browser verification with physical webcam. |

## Known Limitations (Phase 2)

- Sleeves hang at a fixed template angle (`sleeveAngleRad`) and do not yet follow elbow/wrist movement (`SkinnedMesh` deformation is scheduled for Phase 3).
- Torso orientation uses 2D shoulder roll (`rotationZ`) without 3D yaw/pitch twisting or forearm depth occlusion (deferred to Phases 3–4).
- Garments render over the full upper body without foreground hand/neck occlusion (`ImageSegmenter` / depth proxies are excluded until Phase 4).
