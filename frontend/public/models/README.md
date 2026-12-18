# Drop-in 3D Garment Models (`.glb`)

Place real sculpted T-shirt models here to replace the built-in procedural meshes automatically:

- `crewneck.glb` (also falls back to `tshirt.glb` if `crewneck.glb` is absent)
- `oversized.glb`
- `longsleeve.glb`

## Guidelines for Open-Source / Blender `.glb` Shirts
1. **Format:** Binary glTF (`.glb`), optionally Draco-compressed (`GLTFLoader` + `DRACOLoader` are enabled automatically).
2. **Orientation:** Front of shirt facing **`+Z`**, upright along **`+Y`**, centered horizontally at `X = 0`.
3. **Optional 10-Bone Rig Names (for live arm/sleeve animation):**
   If your `.glb` includes a skeleton with these bone names (T-pose bind along `-X` / `+X`), `PoseRigSolver` will animate the sleeves and torso automatically:
   - `Root`, `Spine`, `Chest`, `Neck`
   - `LeftShoulder`, `LeftUpperArm`, `LeftForearm`
   - `RightShoulder`, `RightUpperArm`, `RightForearm`
4. **Static `.glb` Shirts:** Un-rigged `.glb` T-shirt models also load and scale onto your chest/shoulders automatically (sleeves stay in their model pose).
5. **Fallback:** If a `.glb` file is missing for a template, the app falls back to the built-in procedural rigged `SkinnedMesh` with zero errors.

