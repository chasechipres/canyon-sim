"""Makes the plants' files smaller to download, once Blender has written them. Run it from here after any plant script:
    python3 lighter.py            all of them
Numbers in the .glb files are rounded to about 1 part in 8,000 (lengths, places in a picture, tones) or 1 in 256 (directions), so that they
squeeze well: a few millimetres at the top of the tallest tree. Phones get each picture at half the size, which is all they keep of it.
"""
import json
import os
import struct
import sys

import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../public/models")
PLANTS = ["aspen", "brush", "conifer", "maple", "oak"]
SIZE = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
FLOAT = 5126


def rounded(a, bits):
    """Floats with this many bits after the first. Rounding them again changes nothing."""
    drop = 23 - bits
    u = (((a.view(np.uint32).astype(np.uint64) + (1 << (drop - 1))) >> drop) << drop).astype(np.uint32)
    u[np.abs(a) < 1e-5] = 0
    return u


def shapes(name):
    path = os.path.join(OUT, f"{name}.glb")
    b = bytearray(open(path, "rb").read())
    n = struct.unpack("<I", b[12:16])[0]
    head, start = json.loads(b[20 : 20 + n]), 20 + n + 8
    way = {a: k for m in head["meshes"] for p in m["primitives"] for k, a in p["attributes"].items()}
    for i, a in enumerate(head["accessors"]):
        if a["componentType"] != FLOAT or i not in way:
            continue
        v = head["bufferViews"][a["bufferView"]]
        assert "byteStride" not in v, "one number after another, as Blender writes them"
        at, count = start + v.get("byteOffset", 0) + a.get("byteOffset", 0), a["count"] * SIZE[a["type"]]
        b[at : at + 4 * count] = rounded(np.frombuffer(b, np.float32, count, at).copy(), 7 if way[i] == "NORMAL" else 12).tobytes()
    open(path, "wb").write(b)


def picture(name):
    os.makedirs(os.path.join(OUT, "phone"), exist_ok=True)
    im = Image.open(os.path.join(OUT, name))
    # Each colour by itself: together, what's see-through would darken the edges of the leaves.
    half = Image.merge(im.mode, [c.resize((im.width // 2, im.height // 2), Image.LANCZOS) for c in im.split()])
    half.save(os.path.join(OUT, "phone", name), quality=88, method=6, exact=True)
    print(f"phone/{name}: {os.path.getsize(os.path.join(OUT, 'phone', name)) / 1024:.0f} KB, {os.path.getsize(os.path.join(OUT, name)) / 1024:.0f} whole")


for plant in sys.argv[1:] or PLANTS:
    shapes(plant)
    picture(f"{plant}.webp")
    picture(f"{plant}-facing.webp")
