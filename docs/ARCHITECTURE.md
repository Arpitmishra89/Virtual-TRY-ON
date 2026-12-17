# Architecture — Live AR Virtual Try-On

This document describes the modular browser architecture defined in `AGENTS.md` and accurately tracks what is **Implemented**, **Planned**, **Tested**, and **Not Tested** at the current milestone.

## Module Boundaries

The application separates responsibilities across distinct layers so MediaPipe pose inference and Three.js rendering remain independent of React component re-renders:

| Layer | Directory / File | Responsibility | Status |
|---|---|---|---|
| **Input Layer** | `frontend/src/input/webcamService.ts` | `getUserMedia` acquisition (`1280×720` ideal with `640×480` fallback), permission/device error classification, disconnect detection, and `MediaStreamTrack` cleanup. | **Implemented** |
| **Vision Layer** | `frontend/src/vision/config.ts`, `frontend/src/vision/poseService.ts` | `PoseLandmarker` initialization (`runningMode: "VIDEO"`, `numPoses: 1`, Lite model), GPU delegate with controlled CPU fallback, `video.currentTime` frame-change gating, monotonic timestamps, and disposal. | **Implemented** |
| **Tracking Layer** | `frontend/src/tracking/landmarkMapper.ts` | Single documented module converting normalized MediaPipe landmarks → mirrored X → NDC → Three.js frustum plane (`z = 0`), plus visibility gating and tracked-keypoint status extraction. | **Implemented** |
| **Tracking (Smoothing)** | `frontend/src/tracking/oneEuroFilter.ts` | 1D/3D One Euro Filter smoothing for jitter suppression. | **Planned (Phase 2–3)** |
| **Rendering Layer** | `frontend/src/rendering/landmarkOverlay.ts`, `frontend/src/rendering/tryOnRenderer.ts` | Transparent Three.js `WebGLRenderer` (`alpha: true`, DPR `<= 1.5`), `ResizeObserver` sizing, preallocated 33-point `InstancedMesh` + `LineSegments` overlay, optional calibration cube, `webglcontextlost` recovery, and disposal. | **Implemented** |
| **UI Layer** | `frontend/src/components/` (`TryOnViewport.tsx`, `DebugHud.tsx`, `CameraControls.tsx`, `ErrorBanner.tsx`) | Aspect-locked `<video>` + `<canvas>` stage, start/stop/mirror controls, throttled (`~4 Hz`) telemetry HUD, and camera/pose error display. | **Implemented** |
| **Geometry & Rig Layer** | `frontend/src/geometry/` | Procedural T-shirt mesh (`crewneck`, `oversized`, `longsleeve`) and 10-bone `SkinnedMesh` deformation. | **Planned (Phase 2–3)** |

## Coordinate Transformation Specification (`landmarkMapper.ts`)

1. **MediaPipe Normalized Space**: `(x, y)` in `[0, 1]` from top-left of the unmirrored `<video>` element.
2. **Horizontal Mirroring**: When `mirrored === true` (video uses CSS `scaleX(-1)`), `mirroredX = 1 - x`.
3. **Normalized Device Coordinates (NDC)**: `ndcX = mirroredX * 2 - 1`, `ndcY = 1 - y * 2`.
4. **Three.js Frustum Plane (`z = 0`)**: With `PerspectiveCamera(fov = 45°, aspect, 0.1, 100)` at `z = 4`:
   - `halfHeight = 4 * tan(22.5°)`
   - `halfWidth = halfHeight * aspect`
   - `worldX = ndcX * halfWidth`, `worldY = ndcY * halfHeight`, `worldZ = 0`.
5. **Depth Policy**: MediaPipe normalized `z` and `worldLandmarks` metric depth are intentionally **not** compared directly against Three.js world `z` in Phase 1.

## Inference & Render Loop Scheduling

- `TryOnRenderer` drives rendering via `requestAnimationFrame`.
- Inside `runPoseStep(nowMs)`, `PoseService.detectFrame(video, nowMs)` gates inference on:
  1. `video.readyState >= 2` and non-zero video dimensions,
  2. `minInferenceIntervalMs` (`16 ms`),
  3. `video.currentTime !== lastVideoTime` (never running inference twice on an unchanged frame),
  4. `document.visibilityState === 'visible'`.
- Mapped landmarks are written into preallocated buffers (`createMappedLandmarkBuffer(33)`) and applied to `LandmarkOverlay` without per-frame object allocations or React `setState` calls.
- UI telemetry updates are throttled to `250 ms` (`~4 Hz`).

## Verification & Test Status

| Check | Status | Notes |
|---|---|---|
| TypeScript check (`npx tsc --noEmit`) | **Tested & Passing** | Strict mode enabled (`strict: true`), 0 errors. |
| Unit tests (`npm run test`) | **Tested & Passing (23/23)** | Vitest (`jsdom`): `webcamService.test.ts` (7), `poseService.test.ts` (6), `landmarkMapper.test.ts` (6), `tryOnRenderer.test.ts` (4). |
| Production build (`npm run build`) | **Tested & Passing** | `tsc -b && vite build` succeeded cleanly. |
| Live webcam & MediaPipe browser test | **Not tested** | Requires browser with physical webcam + network access to MediaPipe CDN/GCS assets. |

## Known Limitations (Phase 1)

- Landmarks are projected onto a calibrated `z = 0` plane; full 3D garment depth scaling and One Euro temporal smoothing are deferred to Phases 2–3.
- MediaPipe WASM and `pose_landmarker_lite.task` assets are loaded from official CDN/GCS URLs on first camera start; offline environments cannot initialize `PoseLandmarker` without local asset hosting.
- Unit tests mock `THREE.WebGLRenderer` and `@mediapipe/tasks-vision` under `jsdom`; real GPU inference and webcam tracking must be verified in a live browser.
