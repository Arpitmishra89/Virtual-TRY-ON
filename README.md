# Live AR Virtual Try-On

Browser-based Live AR Virtual Try-On built incrementally with React, TypeScript, Vite, Three.js (`0.187.0`), and MediaPipe Tasks Vision (`1.4.0`).

> **Current Milestone:** **Phase 4 — Full Occlusion (4A Depth Proxies + 4B `ImageSegmenter` Foreground Compositing)** — calibrated metric depth capsules, 3-frame forearm hysteresis, lazy-loaded `selfie_multiclass_256x256` segmentation with iOS Safari CPU safeguard, 3-frame temporal mask ring buffer, and WebGL 2 GLSL foreground compositing.

## Project Structure

```text
ThreeJs/
├── AGENTS.md                   # Engineering rules, pinned stack, and milestone protocol
├── README.md                   # Setup and verification instructions
├── docs/
│   └── ARCHITECTURE.md         # Module architecture, rig & occlusion specs, status, and roadmap
└── frontend/
    ├── package.json            # Pinned dependencies (three@0.187.0, @mediapipe/tasks-vision@1.4.0)
    ├── package-lock.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── App.tsx             # Root UI composition and camera/pose/segmenter/garment lifecycle
        ├── main.tsx
        ├── index.css
        ├── testSetup.ts
        ├── types/ar.ts         # Shared Input, Vision, Tracking, Geometry, and Renderer contracts
        ├── input/
        │   ├── webcamService.ts
        │   └── __tests__/webcamService.test.ts
        ├── vision/
        │   ├── config.ts
        │   ├── poseService.ts
        │   ├── segmenterService.ts
        │   └── __tests__/
        │       ├── poseService.test.ts
        │       └── segmenterService.test.ts
        ├── tracking/
        │   ├── landmarkMapper.ts
        │   ├── oneEuroFilter.ts
        │   └── __tests__/
        │       ├── landmarkMapper.test.ts
        │       └── oneEuroFilter.test.ts
        ├── geometry/
        │   ├── garmentTemplates.ts
        │   ├── garmentTexture.ts
        │   ├── garmentBuilder.ts
        │   └── __tests__/garmentBuilder.test.ts
        ├── rendering/
        │   ├── foregroundCompositor.ts
        │   ├── garmentPlacement.ts
        │   ├── landmarkOverlay.ts
        │   ├── occlusionManager.ts
        │   ├── poseRigSolver.ts
        │   ├── tryOnRenderer.ts
        │   └── __tests__/
        │       ├── foregroundCompositor.test.ts
        │       ├── garmentPlacement.test.ts
        │       ├── occlusionManager.test.ts
        │       ├── poseRigSolver.test.ts
        │       └── tryOnRenderer.test.ts
        └── components/
            ├── CameraControls.tsx
            ├── DebugHud.tsx
            ├── ErrorBanner.tsx
            ├── TemplateSelector.tsx
            └── TryOnViewport.tsx
```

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

## Phase 4 Manual Verification Checklist

1. Start the dev server (`npm run dev`) and open `http://localhost:5173`.
2. Click **Start Camera**:
   - Confirm `PoseLandmarker` starts first without blocking the camera feed, and `Seg AI` lazy-loads right after (`Seg: ... FPS` appears in header & Debug HUD).
3. **Foreground Skin, Hair & Hands Preservation:**
   - Pass your bare hand/fingers in front of the shirt chest and collar: confirm your hand/fingers and hair stay cleanly in front of the shirt without capsule clipping.
   - Confirm the shirt still covers your existing clothes (`clothes` class) cleanly.
4. **Mask & Capsule Debug Toggles:**
   - Toggle **Mask Preview: On** to inspect the color-coded multiclass segmentation mask (`hair` amber, `body-skin` rose, `face-skin` cyan, `clothes` emerald).
   - Toggle **Skin/Hair Seg: Off / On** and **Depth Occlusion: Off / On** to compare depth-proxy occlusion vs. full depth + segmentation compositing.

## Milestone Status

- **Phase 0 (Foundation):** Implemented & Tested
- **Phase 1 (Pose Detection):** Implemented & Tested (verified in live browser)
- **Phase 2 (Garment Overlay):** Implemented & Tested (verified in live browser)
- **Phase 3 (Garment Deformation):** Implemented & Tested (verified in live browser)
- **Phase 4A (Depth-Proxy Occlusion):** Implemented & Tested (verified in live browser)
- **Phase 4B (`ImageSegmenter` Compositing):** Implemented & Unit Tested (live webcam segmentation check pending)
- **Phase 5 (Merchant Pipeline):** Planned
