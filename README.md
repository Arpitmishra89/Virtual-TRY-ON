# Live AR Virtual Try-On

Browser-based Live AR Virtual Try-On built incrementally with React, TypeScript, Vite, Three.js (`0.187.0`), and MediaPipe Tasks Vision (`1.4.0`).

> **Current Milestone:** **Phase 6 — Optimization** — 10-cycle measured `QualityTierManager` (`auto | high | balanced | low`), dynamic DPR clamping (`1.0`–`1.5`), adaptive segmentation stride & `640×480` low-tier webcam cap, Rollup vendor chunk splitting (`three-vendor`, `mediapipe-vendor`, `ui-vendor`), LRU merchant texture cache bounds (`<= 8` textures), and mobile touch/viewport polish.

## Project Structure

```text
ThreeJs/
├── AGENTS.md                   # Engineering rules, pinned stack, and milestone protocol
├── README.md                   # Setup and verification instructions
├── docs/
│   └── ARCHITECTURE.md         # Module architecture, UV & occlusion specs, status, and roadmap
├── backend/
│   ├── .env.example
│   ├── requirements.txt
│   ├── assets/
│   │   ├── templates/          # Reference 2D UV guide PNGs (crewneck, oversized, longsleeve)
│   │   └── samples/            # Generated sample flat-lay garment PNGs
│   ├── scripts/
│   │   ├── generate_templates.py
│   │   └── blender_bake_example.py
│   ├── app/
│   │   ├── config.py
│   │   ├── main.py             # FastAPI endpoints (/api/health, /api/garments, upload/delete)
│   │   ├── models.py
│   │   ├── storage.py          # StorageAdapter (LocalStorageAdapter default, S3 stub)
│   │   └── services/
│   │       └── uv_pipeline.py  # Background removal, lighting cleanup & cylindrical UV projection
│   └── tests/
│       └── test_api.py
└── frontend/
    ├── package.json            # Pinned dependencies (three@0.187.0, @mediapipe/tasks-vision@1.4.0)
    ├── package-lock.json
    ├── tsconfig.json
    ├── vite.config.ts          # Includes dev proxy (/api and /static -> http://127.0.0.1:8000)
    ├── public/models/          # Optional drop-in Draco/glTF garment meshes
    ├── index.html
    └── src/
        ├── App.tsx             # Root UI composition and camera/pose/segmenter/merchant lifecycle
        ├── main.tsx
        ├── index.css
        ├── testSetup.ts
        ├── api/merchantClient.ts
        ├── types/ar.ts
        ├── input/
        │   ├── webcamService.ts
        │   └── __tests__/webcamService.test.ts
        ├── vision/
        │   ├── config.ts
        │   ├── poseService.ts
        │   ├── segmenterService.ts
        │   ├── tierManager.ts
        │   └── __tests__/
        │       ├── poseService.test.ts
        │       ├── segmenterService.test.ts
        │       └── tierManager.test.ts
        ├── tracking/
        │   ├── landmarkMapper.ts
        │   ├── oneEuroFilter.ts
        │   └── __tests__/
        │       ├── landmarkMapper.test.ts
        │       └── oneEuroFilter.test.ts
        ├── fitting/
        │   ├── types.ts
        │   ├── bodyMeasurements.ts
        │   ├── bodyProfileEstimator.ts
        │   ├── fitPresets.ts
        │   ├── fitSolver.ts
        │   ├── garmentConstraints.ts
        │   ├── deformationSolver.ts
        │   ├── fittingManager.ts
        │   └── __tests__/fittingEngine.test.ts
        ├── geometry/
        │   ├── garmentTemplates.ts
        │   ├── garmentTexture.ts
        │   ├── garmentBuilder.ts
        │   ├── glbGarmentLoader.ts
        │   └── __tests__/
        │       ├── garmentBuilder.test.ts
        │       └── glbGarmentLoader.test.ts
        ├── rendering/
        │   ├── ambientLightEstimator.ts
        │   ├── foregroundCompositor.ts
        │   ├── garmentPlacement.ts
        │   ├── landmarkOverlay.ts
        │   ├── occlusionManager.ts
        │   ├── poseRigSolver.ts
        │   ├── tryOnRenderer.ts
        │   └── __tests__/
        │       ├── ambientLightEstimator.test.ts
        │       ├── foregroundCompositor.test.ts
        │       ├── garmentPlacement.test.ts
        │       ├── occlusionManager.test.ts
        │       ├── poseRigSolver.test.ts
        │       └── tryOnRenderer.test.ts
        └── components/
            ├── CameraControls.tsx
            ├── DebugHud.tsx
            ├── ErrorBanner.tsx
            ├── MerchantUploadDrawer.tsx
            ├── TemplateSelector.tsx
            └── TryOnViewport.tsx
```

## Local Setup & Commands

### 1. Backend (FastAPI Merchant Pipeline)

On Windows PowerShell:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe scripts\generate_templates.py
.\.venv\Scripts\python.exe -m pytest -v
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

On macOS / Linux:

```bash
cd backend
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python scripts/generate_templates.py
.venv/bin/python -m pytest -v
.venv/bin/python -m uvicorn app.main:app --reload --port 8000
```

### 2. Frontend (React + Vite + Three.js)

```bash
cd frontend
npm install
npx tsc --noEmit
npm run test
npm run build
npm run dev
```

Then open `http://localhost:5173` in your browser. (If the backend is offline, the frontend falls back cleanly to built-in templates.)

## Phase 5 Manual Verification Checklist

1. Start both servers (`uvicorn app.main:app --port 8000` in `backend/` and `npm run dev` in `frontend/`).
2. Open `http://localhost:5173` and click **Merchant Upload**.
3. Upload one of the generated sample flat-lay images from `backend/assets/samples/` (or your own flat-lay T-shirt photo), choose a template (`Crewneck Tee`, `Oversized Tee`, `Longsleeve Tee`), and click **Generate UV & Wear in AR**.
4. Confirm the generated `1024×1024` WebP UV preview displays inside the drawer and immediately renders on the 3D garment in the live camera feed.
5. Switch between built-in templates and uploaded merchant cards, and test deleting an uploaded garment card.

## Milestone Status

- **Phase 0 (Foundation):** Implemented & Tested
- **Phase 1 (Pose Detection):** Implemented & Tested (verified in live browser)
- **Phase 2 (Garment Overlay):** Implemented & Tested (verified in live browser)
- **Phase 3 (Garment Deformation):** Implemented & Tested (verified in live browser)
- **Phase 4A (Depth-Proxy Occlusion):** Implemented & Tested (verified in live browser)
- **Phase 4B (`ImageSegmenter` Compositing):** Implemented & Unit Tested
- **Phase 5 (Merchant Pipeline):** Implemented & Unit Tested (backend `pytest` + frontend Vitest/build verified; live end-to-end upload check pending)
- **Phase 6 (Optimization):** Implemented & Unit Tested (`QualityTierManager`, bundle chunk splitting, LRU texture cache, and mobile responsive polish verified via Vitest & build; live mobile/device profiling pending)
