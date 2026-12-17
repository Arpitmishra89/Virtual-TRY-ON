# Live AR Virtual Try-On

Browser-based Live AR Virtual Try-On built incrementally with React, TypeScript, Vite, Three.js (`0.187.0`), and MediaPipe Tasks Vision (`1.4.0`).

> **Current Milestone:** **Phase 0 — Foundation** (Webcam capture, transparent Three.js `WebGLRenderer` overlay, rotating 3D cube, responsive resizing, and resource cleanup).

## Project Structure

```text
ThreeJs/
├── AGENTS.md                   # Engineering rules, pinned stack, and milestone protocol
├── README.md                   # Setup and verification instructions
├── docs/
│   └── ARCHITECTURE.md         # Module architecture, implementation status, and roadmap
└── frontend/
    ├── package.json            # Pinned dependencies (three@0.187.0, @mediapipe/tasks-vision@1.4.0)
    ├── package-lock.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── App.tsx             # Root UI composition and camera lifecycle state
        ├── main.tsx
        ├── index.css
        ├── types/ar.ts         # Shared Input & Renderer TypeScript contracts
        ├── input/
        │   ├── webcamService.ts
        │   └── __tests__/webcamService.test.ts
        ├── rendering/
        │   ├── phase0Renderer.ts
        │   └── __tests__/phase0Renderer.test.ts
        └── components/
            ├── CameraControls.tsx
            ├── ErrorBanner.tsx
            └── TryOnViewport.tsx
```

## Prerequisites

- **Node.js** 20+ (verified with Node v24.16.0 / npm 11.13.0)
- Modern browser with WebGL 2 and `navigator.mediaDevices.getUserMedia` support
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

## Phase 0 Manual Verification Checklist

1. Start the dev server (`npm run dev`) and open `http://localhost:5173`.
2. Verify the transparent Three.js overlay renders a rotating 3D cube smoothly before and after camera activation.
3. Click **Start Camera** and approve browser permission:
   - Confirm the live webcam feed appears underneath the rotating cube.
   - Confirm horizontal mirroring (`Mirror: On`) flips the video and keeps the viewport synchronized.
4. Resize the browser window (desktop and narrow mobile width) and verify the `<video>` and `<canvas>` remain aligned without distortion.
5. Click **Stop Camera** and confirm the webcam indicator LED turns off and all `MediaStreamTrack`s stop.
6. Test denying camera permission (or disconnecting a camera) and confirm a clear error banner appears without uncaught console exceptions.

## Milestone Status

- **Phase 0 (Foundation):** Implemented
- **Phase 1 (Pose Detection):** Planned
- **Phase 2 (Garment Overlay):** Planned
- **Phase 3 (Garment Deformation):** Planned
- **Phase 4 (Occlusion):** Planned
- **Phase 5 (Merchant Pipeline):** Planned

