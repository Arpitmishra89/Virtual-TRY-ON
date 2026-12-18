"""
Optional offline Blender CLI reference script (NOT imported or required at runtime).

Usage:
    blender --background path/to/template.blend --python backend/scripts/blender_bake_example.py -- \
        --texture backend/storage/textures/<id>/albedo.webp \
        --output backend/storage/textures/<id>/baked.png
"""

from __future__ import annotations

import argparse
import sys


def parse_args(argv: list[str]) -> argparse.Namespace:
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    parser = argparse.ArgumentParser(description="Offline Blender texture baker reference")
    parser.add_argument("--texture", required=True, help="Input projected WebP texture path")
    parser.add_argument("--output", required=True, help="Output baked texture PNG path")
    return parser.parse_args(argv)


def main() -> None:
    try:
        import bpy  # type: ignore[import-not-found]
    except ImportError:
        print("This reference script must be executed inside Blender (`blender --background --python ...`).")
        return

    args = parse_args(sys.argv)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    print(f"Blender offline baker ready: input={args.texture}, output={args.output}")


if __name__ == "__main__":
    main()

