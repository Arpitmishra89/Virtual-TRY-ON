# AGENTS.md

# Project: Live AR Virtual Try-On

## 1. Project Mission

Build a lightweight, browser-based Live AR Virtual Try-On application.

The primary objective is to render a procedural 3D garment over a person's upper body using webcam input and MediaPipe pose landmarks.

The garment must follow the person's body position and movement with stable alignment.

The application must prioritize:
1. Correctness.
2. Real-time responsiveness.
3. Maintainable architecture.
4. Low memory consumption.
5. Browser compatibility.
6. Incremental and verifiable development.

Do not prioritize advanced features over a working virtual mirror.

---

## 2. Mandatory Technology Stack

Use the following technologies:

### Frontend
- React
- TypeScript
- Vite

### Computer Vision
- @mediapipe/tasks-vision@1.4.0
- PoseLandmarker

### 3D Rendering
- three@0.187.0
- @types/three
- WebGLRenderer
- BufferGeometry
- MeshStandardMaterial
- SkinnedMesh when required.

### Utilities
- lucide-react
- Vitest

Do not silently upgrade pinned dependencies.

Do not introduce alternative frameworks or rendering engines without documenting the reason and requesting approval.

---

## 3. Architecture Rules

Maintain clear separation between these modules:

### A. Input Layer
Responsible for webcam initialization, MediaStream lifecycle, permission handling, camera resolution and mirroring.

### B. Vision Layer
Responsible for MediaPipe initialization, pose inference, landmark extraction and inference scheduling.

### C. Tracking Layer
Responsible for landmark normalization, coordinate conversion, confidence validation and One Euro filtering.

### D. Geometry Layer
Responsible for procedural garment generation, UV coordinates, mesh topology, vertex normals and skinning weights.

### E. Rendering Layer
Responsible for Three.js scene management, camera configuration, materials, rendering and resource disposal.

### F. UI Layer
Responsible for the viewport, garment selection, camera controls and telemetry.

Do not mix MediaPipe inference, React state management and Three.js rendering inside a single component.

Keep rendering logic independent of React component re-rendering.

---

## 4. Strict Scope Restrictions

The current development stage is Live AR only.

DO NOT implement:

- Diffusion models.
- IDM-VTON.
- CatVTON.
- CatV2TON.
- Video VTON.
- Cloud VTON APIs.
- FASHN adapters.
- Server-side webcam processing.
- Studio Snapshot endpoints.
- Backend image generation.
- ImageSegmenter during Phases 0–3.
- Merchant UV processing during Phases 0–4.
- Blender runtime dependencies.
- Real-time cloth simulation.

These features are outside the current scope.

Do not create unnecessary placeholder services for excluded functionality.

---

## 5. Development Workflow

Development must follow the approved milestones.

### Phase 0: Foundation
- Scaffold the application.
- Configure Vite and TypeScript.
- Implement webcam access.
- Display camera feed.
- Initialize Three.js.
- Render a rotating cube.

### Phase 1: Pose Detection
- Initialize PoseLandmarker.
- Display all 33 landmarks.
- Implement landmark mapping.
- Validate coordinate conversion.
- Handle inference errors.

### Phase 2: Garment Overlay
- Generate procedural T-shirt geometry.
- Calculate shoulder-based alignment.
- Position collar and torso.
- Add basic garment texture.
- Implement body-relative scaling.

### Phase 3: Deformation
- Introduce the garment skeleton.
- Add skinning weights.
- Implement landmark smoothing.
- Support arm and torso movement.

### Phase 4: Occlusion
- Introduce depth capsules.
- Validate depth coordinates.
- Add ImageSegmenter.
- Implement foreground compositing.

### Phase 5: Merchant Pipeline
- Introduce FastAPI.
- Process merchant images.
- Generate UV textures.
- Integrate product metadata.

### Phase 6: Optimization
- Performance profiling.
- Adaptive quality.
- Mobile compatibility.
- Memory and resource management.

Never skip a milestone without explicit approval.

---

## 6. Coding Standards

- Use strict TypeScript.
- Avoid unnecessary `any`.
- Use interfaces and types for module contracts.
- Keep functions small and focused.
- Avoid circular dependencies.
- Use descriptive variable names.
- Avoid unnecessary abstraction.
- Document complex mathematical transformations.
- Keep constants in centralized configuration files.
- Avoid hardcoded coordinates scattered across modules.
- Use dependency injection or explicit configuration where useful.
- Handle all asynchronous operations safely.

Do not duplicate logic between React components.

Do not store every MediaPipe landmark in React state on every frame.

Use refs or engine-owned mutable data for high-frequency updates.

---

## 7. Performance Rules

The application must be designed for real-time browser rendering.

- Keep rendering and inference schedules independent.
- Do not run inference repeatedly on the same video frame.
- Avoid unnecessary allocations in the animation loop.
- Reuse vectors, matrices and typed arrays.
- Reuse geometries and materials when possible.
- Avoid recreating the garment mesh on every frame.
- Dispose unused textures, geometries and materials.
- Stop MediaStream tracks when the camera is stopped.
- Cancel animation loops when the engine is disposed.
- Avoid unnecessary React re-renders.
- Handle browser tab visibility changes.

Do not optimize blindly. Measure performance and document findings.

---

## 8. Privacy and Security

- Webcam frames must remain in the browser.
- Never transmit user webcam frames to the backend.
- Never upload webcam recordings automatically.
- Camera access must require explicit browser permission.
- Provide a clear camera stop control.
- Do not log personal image data.
- Do not expose API credentials in frontend code.

Merchant uploads, when introduced, must have independent validation and processing.

---

## 9. Error Handling

Handle:
- Camera permission denial.
- Missing camera.
- Camera disconnection.
- Unsupported browser features.
- MediaPipe initialization failure.
- Model download failure.
- GPU delegate initialization failure.
- CPU fallback failure.
- WebGL context loss.
- Invalid landmark visibility.
- Empty or incomplete pose results.

Display understandable errors in the UI.

Never silently hide initialization or inference failures.

---

## 10. Testing Requirements

Every milestone must be tested before moving forward.

### Required checks
- TypeScript typecheck.
- Production build.
- Unit tests.
- Manual browser verification.

### Initial commands

```bash
npm install
npx tsc --noEmit
npm run test
npm run build
npm run dev
```

Tests must cover:
- Landmark coordinate mapping.
- Mirroring.
- One Euro Filter behavior.
- Invalid timestamps.
- Garment dimension calculations.
- Geometry generation.
- Resource disposal where practical.

Do not mark tests as passing unless they have actually been executed.

Do not invent test results or claim browser verification without performing it.

---

## 11. Milestone Completion Protocol

At the end of every milestone, provide:

1. Files created.
2. Files modified.
3. Architecture implemented.
4. Dependencies added.
5. Commands executed.
6. Test results.
7. Known issues.
8. Manual testing instructions.
9. Acceptance criteria completed.
10. Recommended next milestone.

Do not proceed automatically to the next milestone.

Wait for the developer to review and approve the current milestone.

---

## 12. Documentation Requirements

Maintain:
- README.md
- docs/ARCHITECTURE.md
- AGENTS.md

Update documentation whenever an architectural decision changes.

Do not document planned functionality as already implemented.

Clearly distinguish:
- Implemented.
- Partially implemented.
- Planned.
- Tested.
- Not tested.

---

## 13. Decision-Making Rules

When multiple implementation options exist:

1. Prefer the simplest technically correct solution.
2. Prefer browser-native capabilities where appropriate.
3. Avoid adding dependencies without justification.
4. Avoid introducing backend infrastructure prematurely.
5. Avoid premature optimization.
6. Prioritize visible, testable functionality.
7. Document important trade-offs.
8. Ask for approval before changing the core architecture.

Never silently replace the approved technology stack.

---

## 14. Definition of Success

The first successful prototype must demonstrate:

- A working webcam preview.
- Correct MediaPipe pose detection.
- Accurate shoulder and torso landmark mapping.
- A visible procedural T-shirt.
- Garment alignment that follows body movement.
- Stable rendering without excessive jitter.
- Working garment template selection.
- Proper cleanup when the camera is stopped.

The project is not considered successful merely because the application starts or the Three.js canvas renders.

The garment must actually follow the user.

**Core principle: Build incrementally. Verify visually. Measure performance. Never claim untested functionality.**