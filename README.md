# Live AR Virtual Try-On

Browser-based Live AR Virtual Try-On built incrementally with React, TypeScript, Vite, Three.js (`0.187.0`), and MediaPipe Tasks Vision (`1.4.0`).

> **Current Milestone:** **Phase 1 — Pose Detection** (`PoseLandmarker` Lite initialization with GPU/CPU fallback, frame-change gating, 33-point landmark overlay, coordinate mapping, and pose telemetry HUD).

## Project Structure

```text
ThreeJs/
├── AGENTS.md                   # Engineering rules, pinned stack, and milestone protocol
├── README.md                   # Setup and verification instructions
├── docs/
│   └── ARCHITECTURE.md         # Module architecture, coordinate spec, status, and roadmap
└── frontend/
    ├── package.json            # Pinned dependencies (three@0.187.0, @mediapipe/tasks-vision@1.4.0)
    ├── package-lock.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── App.tsx             # Root UI composition and camera/pose lifecycle state
        ├── main.tsx
        ├── index.css
        ├── types/ar.ts         # Shared Input, Vision, Tracking, and Renderer contracts
        ├── input/
        │   ├── webcamService.ts
        │   └── __tests__/webcamService.test.ts
        ├── vision/
        │   ├── config.ts
        │   ├── poseService.ts
        │   └── __tests__/poseService.test.ts
        ├── tracking/
        │   ├── landmarkMapper.ts
        │   └── __tests__/landmarkMapper.test.ts
        ├── rendering/
        │   ├── landmarkOverlay.ts
        │   ├── tryOnRenderer.ts
        │   └── __tests__/tryOnRenderer.test.ts
        └── components/
            ├── CameraControls.tsx
            ├── DebugHud.tsx
            ├── ErrorBanner.tsx
            └── TryOnViewport.tsx
```

## Prerequisites

- **Node.js** 20+ (verified with Node v24.16.0 / npm 11.13.0)
- Modern browser with WebGL 2 and `navigator.mediaDevices.getUserMedia` support
- Network access on first run to fetch official MediaPipe WASM & `PoseLandmarker` Lite assets from jsDelivr / Google Cloud Storage
- A local webcam (for live camera verification)

## Local Setup & Commands

Run all commands inside `frontend/`:

```bash
cd frontend
npm install
npx tsc --noEmit
npm run test
npm run build
npm run dev
```

On Windows PowerShell:

```powershell
cd frontend
npm install
npx tsc --noEmit
npm run test
npm run build
npm run dev
```

Then open `http://localhost:5173` in your browser.

## Phase 1 Manual Verification Checklist

1. Start the dev server (`npm run dev`) and open `http://localhost:5173`.
2. Click **Start Camera** and approve browser permission:
   - Confirm the live webcam feed appears and the Debug HUD transitions from `Loading Lite model...` to `Ready (GPU)` (or `Ready (CPU)` if WebGL delegate falls back).
3. Stand in view of the camera (head and upper body visible):
   - Confirm all 33 pose landmarks and skeleton lines render aligned over your body.
   - Confirm shoulders (`11`, `12`) and hips (`23`, `24`) appear in green, tracked upper-body points (`0`, `13`–`16`) in cyan, and secondary landmarks in slate-blue.
   - Check the Debug HUD keypoint chips (`Nose (0)`, `L/R Shoulder`, `L/R Elbow`, `L/R Wrist`, `L/R Hip`) light up green as those joints enter the frame.
4. Toggle **Mirror: On / Off** and verify the 33-point skeleton stays locked to your mirrored/unmirrored limbs.
5. Toggle **33-Point Skeleton** and **Cube** controls in the Debug HUD and confirm zero console errors.
6. Click **Stop Camera** and confirm the landmark overlay clears and the camera indicator turns off.

## Milestone Status

- **Phase 0 (Foundation):** Implemented & Unit Tested
- **Phase 1 (Pose Detection):** Implemented & Unit Tested (live webcam browser check pending)
- **Phase 2 (Garment Overlay):** Planned
- **Phase 3 (Garment Deformation):** Planned
- **Phase 4 (Occlusion):** Planned
- **Phase 5 (Merchant Pipeline):** Planned
