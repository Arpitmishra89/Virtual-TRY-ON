# Live AR Virtual Try-On

Browser-based Live AR Virtual Try-On built incrementally with React, TypeScript, Vite, Three.js (`0.187.0`), and MediaPipe Tasks Vision (`1.4.0`).

> **Current Milestone:** **Phase 2 — Garment Overlay** (One Euro Filter smoothing, procedural `crewneck`/`oversized`/`longsleeve` T-shirts, shoulder-based anchoring, collar/torso placement, body-relative scaling, and procedural fabric textures).

## Project Structure

```text
ThreeJs/
├── AGENTS.md                   # Engineering rules, pinned stack, and milestone protocol
├── README.md                   # Setup and verification instructions
├── docs/
│   └── ARCHITECTURE.md         # Module architecture, math specs, status, and roadmap
└── frontend/
    ├── package.json            # Pinned dependencies (three@0.187.0, @mediapipe/tasks-vision@1.4.0)
    ├── package-lock.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── App.tsx             # Root UI composition and camera/pose/garment lifecycle
        ├── main.tsx
        ├── index.css
        ├── types/ar.ts         # Shared Input, Vision, Tracking, Geometry, and Renderer contracts
        ├── input/
        │   ├── webcamService.ts
        │   └── __tests__/webcamService.test.ts
        ├── vision/
        │   ├── config.ts
        │   ├── poseService.ts
        │   └── __tests__/poseService.test.ts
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
        │   ├── garmentPlacement.ts
        │   ├── landmarkOverlay.ts
        │   ├── tryOnRenderer.ts
        │   └── __tests__/
        │       ├── garmentPlacement.test.ts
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

## Phase 2 Manual Verification Checklist

1. Start the dev server (`npm run dev`) and open `http://localhost:5173`.
2. Click **Start Camera** and stand in view with your head and shoulders visible.
3. Confirm the procedural **Crewneck Tee** renders over your upper body:
   - The collar sits cleanly below your neck/clavicle.
   - Moving left/right, stepping closer/farther, and tilting your shoulders moves, scales, and rotates the shirt smoothly without excessive jitter.
   - If your hips are below the bottom edge of the camera frame, confirm the Debug HUD reports `Hip Ratio Fallback` and the shirt torso still scales naturally.
4. Switch between **Crewneck Tee**, **Oversized Boxy**, and **Long Sleeve** in the template bar and confirm instant switching with distinct silhouette width, sleeve length, and fabric texture.
5. Toggle **33-Point Skeleton** and **Mesh Wireframe** in the Debug HUD to inspect landmark alignment against the garment mesh, and adjust **One Euro minCutoff / beta** sliders to verify smoothing responsiveness.
6. Click **Stop Camera** and confirm the garment hides cleanly and the webcam stream stops.

## Milestone Status

- **Phase 0 (Foundation):** Implemented & Tested
- **Phase 1 (Pose Detection):** Implemented & Tested (verified in live browser)
- **Phase 2 (Garment Overlay):** Implemented & Unit Tested (live webcam garment check pending)
- **Phase 3 (Garment Deformation):** Planned (10-bone `SkinnedMesh` arm & shoulder deformation)
- **Phase 4 (Occlusion):** Planned
- **Phase 5 (Merchant Pipeline):** Planned
