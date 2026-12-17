# Architecture — Live AR Virtual Try-On

This document describes the modular browser architecture defined in `AGENTS.md` and accurately tracks what is **Implemented**, **Planned**, **Tested**, and **Not Tested** at the current milestone.

## Module Boundaries

The application separates responsibilities across distinct layers so Three.js rendering and future MediaPipe inference remain independent of React component re-renders:

| Layer | Directory / File | Responsibility | Status |
|---|---|---|---|
| **Input Layer** | `frontend/src/input/webcamService.ts` | `getUserMedia` acquisition (`1280×720` ideal with `640×480` fallback), permission/device error classification, disconnect detection, and `MediaStreamTrack` cleanup. | **Implemented** |
| **Rendering Layer (Phase 0)** | `frontend/src/rendering/phase0Renderer.ts` | Transparent Three.js `WebGLRenderer` (`alpha: true`, DPR capped at `1.5`), `PerspectiveCamera`, `ResizeObserver` viewport sync, rotating calibration cube, `webglcontextlost` recovery, and full WebGL resource disposal. | **Implemented** |
| **UI Layer** | `frontend/src/components/` (`TryOnViewport.tsx`, `CameraControls.tsx`, `ErrorBanner.tsx`) | Synchronized `<video>` + `<canvas>` aspect-locked stage, start/stop/mirror controls, error display, and throttled (`~4 Hz`) renderer telemetry. | **Implemented** |
| **Vision Layer** | `frontend/src/vision/` | `PoseLandmarker` (`runningMode: "VIDEO"`, `numPoses: 1`, GPU/CPU fallback, frame-change gating). | **Planned (Phase 1)** |
| **Tracking Layer** | `frontend/src/tracking/` | Normalized landmark coordinate conversion, mirroring, visibility checks, and One Euro filtering. | **Planned (Phase 1–2)** |
| **Geometry & Rig Layer** | `frontend/src/geometry/` | Procedural T-shirt mesh (`crewneck`, `oversized`, `longsleeve`) and 10-bone `SkinnedMesh` deformation. | **Planned (Phase 2–3)** |

## Phase 0 Synchronization & Mirroring Design

1. **Aspect-Locked Stage (`TryOnViewport.tsx`)**:
   - An outer container is observed via `ResizeObserver`.
   - The inner `.stage-frame` computes exact pixel dimensions matching the active webcam stream's `videoWidth / videoHeight` (defaulting to `16 / 9` when idle).
   - Both `<video>` and `<canvas>` fill `.stage-frame` (`inset: 0; width: 100%; height: 100%`), preventing aspect distortion or hidden cropping.
   - `Phase0Renderer.resize(width, height)` updates `WebGLRenderer` size, clamped DPR (`<= 1.5`), and `PerspectiveCamera.aspect` synchronously.
2. **Consistent Horizontal Mirroring**:
   - `<video>` applies CSS `transform: scaleX(-1)` when `mirrored === true`.
   - `<canvas>` remains unflipped in DOM/CSS so future 3D garment textures/logos stay upright; `Phase0Renderer.setMirrored(mirrored)` reverses horizontal cube rotation sign in Phase 0 and establishes the `mirrored` flag for Phase 1 landmark coordinate mapping.
3. **Render Loop Isolation**:
   - `Phase0Renderer` owns its own `requestAnimationFrame` loop and never triggers React `setState` per frame. Telemetry (`fps`, `width`, `height`, `dpr`, `contextLost`) is emitted at most every `250 ms` (`~4 Hz`).

## Verification & Test Status

| Check | Status | Notes |
|---|---|---|
| TypeScript check (`npx tsc --noEmit`) | **Tested & Passing** | Strict mode enabled (`strict: true`), 0 errors. |
| Unit tests (`npm run test`) | **Tested & Passing (10/10)** | Vitest (`jsdom`) covering `WebcamService` (7 tests: resolution fallback, disconnect, permission/device errors, track cleanup) and `Phase0Renderer` (3 tests: DPR clamping, resize, WebGL context loss, disposal with mocked `WebGLRenderer`). |
| Production build (`npm run build`) | **Tested & Passing** | `tsc -b && vite build` succeeded cleanly. |
| Live browser & webcam verification | **Not tested** | Browser automation could not attach (`DevToolsActivePort` unavailable); manual browser + physical webcam verification pending. |

## Known Limitations (Phase 0)

- No MediaPipe `PoseLandmarker` inference or body tracking is present yet (scheduled for Phase 1).
- No sample image/video upload fallback is included in Phase 0; live camera preview requires a physical or virtual webcam device.
- Vitest runs in `jsdom` with a mocked `THREE.WebGLRenderer`; real GPU shader compilation and browser `getUserMedia` hardware behavior must be verified in a real browser.

