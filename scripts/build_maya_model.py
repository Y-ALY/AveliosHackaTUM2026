"""Create Maya's visual variants from the registered CC0 exam meshes, preserving limb coordinates."""
import json
import struct
from pathlib import Path

import numpy as np

ASSETS = Path(__file__).resolve().parents[1] / "assets"


def load(name):
    raw = (ASSETS / name).read_bytes()
    end = 20 + struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20:end])
    binary = raw[end + 8:]
    views = [bytearray(binary[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])
             for v in doc["bufferViews"]]
    return doc, views


def save(name, doc, views):
    binary = bytearray()
    for view, block in zip(doc["bufferViews"], views):
        binary.extend(bytes(-len(binary) % 4))
        view.update(byteOffset=len(binary), byteLength=len(block))
        binary.extend(block)
    doc["buffers"][0]["byteLength"] = len(binary)
    binary.extend(bytes(-len(binary) % 4))
    header = json.dumps(doc, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    (ASSETS / "appearances" / name).write_bytes(
        struct.pack("<4sIII4s", b"glTF", 2, 28 + len(header) + len(binary), len(header), b"JSON")
        + header + struct.pack("<I4s", len(binary), b"BIN\0") + binary)


def build(version):
    doc, views = load(f"adult-exam-v{version}.glb")
    if version == 2:
        # Fit the short crop and its matching alpha texture to Maya's scalp.
        donor, source = load("sam-exam-v2.glb")
        hair = next(i for i, node in enumerate(doc["nodes"]) if node["name"] == "Hair")
        mesh = doc["meshes"][doc["nodes"][hair]["mesh"]]
        source_mesh = donor["meshes"][next(n["mesh"] for n in donor["nodes"] if n["name"] == "Hair")]
        a, b = mesh["primitives"][0], source_mesh["primitives"][0]
        for target, original in [(a["indices"], b["indices"]), *[(i, b["attributes"][k]) for k, i in a["attributes"].items()]]:
            view = doc["accessors"][target]["bufferView"]
            accessor = donor["accessors"][original]
            views[view] = source[accessor["bufferView"]]
            doc["accessors"][target] = dict(accessor, bufferView=view)
        texture = next(im for im in doc["images"] if im["name"].startswith("hair_"))
        source_tex = next(im for im in donor["images"] if im["name"].startswith("hair_"))
        views[texture["bufferView"]] = source[source_tex["bufferView"]]
        texture["name"] = source_tex["name"]
        mesh["name"] = "Maya_short_crop"

    seen = set()
    for node in doc["nodes"]:
        if "mesh" not in node:
            continue
        for prim in doc["meshes"][node["mesh"]]["primitives"]:
            idx = prim["attributes"]["POSITION"]
            if idx in seen:
                continue
            seen.add(idx)
            acc = doc["accessors"][idx]
            pts = np.frombuffer(views[acc["bufferView"]], dtype="<f4", count=3*acc["count"],
                                offset=acc.get("byteOffset", 0)).reshape(-1, 3)
            if version == 2 and node["name"] == "Hair":
                pts[:] = pts * [1.04, .98, 1.02] + [0, -.080, -.014]
            # Broaden the cheekbones and taper the chin; apply to facial details too.
            y = pts[:, 1].copy()
            cheek, chin = (1.535, 1.465) if version == 2 else (1.62, 1.55)
            pts[:, 0] *= 1 + .12*np.exp(-((y-cheek)/.045)**2) - .10*np.exp(-((y-chin)/.025)**2)
            acc.update(min=pts.min(axis=0).tolist(), max=pts.max(axis=0).tolist())
    for mat in doc["materials"]:
        name = mat["name"]
        if name in ("Hair", "Brows", "Eyebrow"):
            color = [.40, .145, .052, 1]
        elif name in ("Dress", "Torso", "RightSleeve", "LeftSleeve"):
            color = [.025, .36, .33, 1]
        elif name == "Skin" or (version == 1 and name in ("Head", "Neck", "LeftHand", "RightHand", "RightUpperArm", "LeftUpperArm", "LeftForearm", "RightForearm", "RightThigh", "LeftThigh", "RightShin", "LeftShin")):
            color = [.62, .295, .17, 1]
        else:
            continue
        mat["pbrMetallicRoughness"]["baseColorFactor"] = color
    save(f"maya-exam-v{version}.glb", doc, views)


if __name__ == "__main__":
    for version in (1, 2):
        build(version)
