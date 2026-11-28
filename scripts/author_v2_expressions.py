"""Add portrait morphs to the blink-only v2 exam exports. See docs/PATIENT_ASSETS.md."""
import argparse
import hashlib
import json
import struct
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, laplacian
from scipy.sparse.linalg import spsolve

ASSETS = Path(__file__).resolve().parents[1] / "assets"
# Inner/outer brow lift, brow squeeze, mouth spread, corner lift (mm), lid closure, jaw angle (degrees).
POSES = {
    "guarded": (-5.1, -1.0, 3.2, -1.7, -1.2, .11, 0),
    "open": (3.2, 2.6, -.8, 3.8, 4.8, .03, 0),
    "distressed": (7.4, -1.6, 2.2, 1.5, -5.6, 0, 2.0),
    "wince": (-5.1, -3.2, 3.4, 5.6, -2.8, .84, 3.1),
    "jawOpen": (0, 0, 0, 0, 0, 0, 5.4),
}


def read_array(doc, binary, index):
    a = doc["accessors"][index]
    dims = {"SCALAR": 1, "VEC3": 3}[a["type"]]

    def view(index, kind, count):
        return np.frombuffer(binary, kind, count, doc["bufferViews"][index].get("byteOffset", 0))

    if "sparse" in a:  # The Blender export stores the original two eyelid poses sparsely.
        s = a["sparse"]
        indices = s["indices"]
        rows = view(indices["bufferView"], {5121: "u1", 5123: "<u2"}[indices["componentType"]], s["count"])
        values = view(s["values"]["bufferView"], "<f4", len(rows) * dims)
        out = np.zeros((a["count"], dims))
        out[rows] = values.reshape(-1, dims)
        return out
    dtype = {5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]]
    return view(a["bufferView"], dtype, a["count"] * dims).reshape(-1, dims)


def smooth(start, end, value):
    t = np.clip((value - start) / (end - start), 0, 1)
    return t * t * (3 - 2 * t)


def mesh_graph(points, triangles):
    edges = triangles[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)
    edges = np.unique(np.sort(edges, axis=1), axis=0)
    i, j = edges.T
    weights = 1 / np.maximum(np.linalg.norm(points[i] - points[j], axis=1), .01)
    graph = coo_matrix((weights, (i, j)), shape=(len(points), len(points))).tocsr()
    return graph + graph.T


def jaw_weights(role, points, triangles):
    _, y, z = points.T  # Millimetres relative to the lip seam.
    if role == "Tongue":
        return np.ones(len(points))
    if role == "Teeth":
        # Split at the existing UV islands: upper/lower incisors overlap vertically in a neutral bite.
        _, islands = connected_components(mesh_graph(points, triangles))
        plane = y - (2 - .13 * (z + 11))
        lower = np.bincount(islands, weights=plane) < 0
        return lower[islands].astype(float)

    # Interpolate along connected skin. The opposed lip rims touch in space but lead to different jaws.
    welded, inverse = np.unique(points, axis=0, return_inverse=True)
    x, y, z = welded.T
    width = 5 + 19 * smooth(13, 51, abs(x))
    seam = -1.6 * smooth(7, 27, abs(x))
    lower = (y < seam - width).astype(float)
    free = abs(y - seam) < width
    laplace = laplacian(mesh_graph(welded, inverse[triangles])).tocsr()
    lower[free] = spsolve(laplace[free][:, free], -(laplace[free] @ lower))
    mask = smooth(-62, -43, y) * smooth(-86, -42, z) * (1 - smooth(51, 76, abs(x)))
    return (lower * mask)[inverse]


def face_delta(role, points, pose, jaw, blink, eye_y, brow_y):
    x, y, z = points.T
    side, lateral = np.sign(x), abs(x)
    inner, outer, squeeze, spread, lift, close, angle = POSES[pose]
    delta = np.zeros_like(points)
    if angle and jaw is not None:
        # Rotate the mandible, lower dental arch and tongue around the same condylar axis.
        a = np.deg2rad(angle)
        h, d = y - 35, z + 91
        delta[:, 1] = jaw * ((np.cos(a) - 1) * h - np.sin(a) * d)
        delta[:, 2] = jaw * (np.sin(a) * h + (np.cos(a) - 1) * d)
    if role == "Tongue" and angle:
        # Let the tongue dorsum settle into the lower arch as the mouth opens.
        delta[:, 1] -= angle * (1.1 + .4 * smooth(-72, -29, z))
        delta[:, 2] -= angle * .32
    if role in ("Teeth", "Tongue"):
        return delta

    front = smooth(-58, -24, z)
    if pose == "jawOpen":
        if role != "Skin":
            return delta
        lip = np.exp(-(x / 21)**4 - (y / 14)**2) * front
        delta[:, 1] += (6.5 - 3.8 * jaw) * lip
        delta[:, 0] -= side * 2.5 * np.exp(-((lateral - 22) / 11)**2 - (y / 12)**2) * front
        return delta
    brow = np.exp(-((y - brow_y) / 11)**2) * smooth(1, 13, lateral) * (1 - smooth(45, 68, lateral))
    brow *= smooth(eye_y + 1, brow_y - 2, y)
    arch = smooth(15, 49, lateral)
    delta[:, 0] -= side * squeeze * (1 - .56 * arch) * brow * front
    delta[:, 1] += (inner + (outer - inner) * arch) * brow * front
    delta[:, 2] += (squeeze * .43 - inner * .13) * brow * front
    if blink is not None:
        delta += close * blink

    corner = np.exp(-((lateral - 24) / 14)**2 - ((y + 1) / 16)**2) * front
    delta[:, 0] += side * spread * corner
    delta[:, 1] += lift * corner
    delta[:, 2] -= .32 * spread * corner
    cheek = np.exp(-((lateral - 37) / 18)**2 - ((y - eye_y + 16) / 12)**2) * front
    if pose == "guarded":
        lips = np.exp(-(x / 21)**4 - (y / 9)**2) * front
        delta[:, 1] -= .30 * y * lips
        delta[:, 2] += 1.5 * lips + 1.6 * np.exp(-(x / 31)**2 - ((y + 32) / 14)**2) * front
    elif pose == "open":
        delta[:, 1] += 1.7 * cheek
        delta[:, 2] += 1.1 * cheek
    elif pose == "wince":
        nose = np.exp(-((lateral - 10) / 8)**2 - ((y - 28) / 12)**2) * front
        delta[:, 1] += 3.8 * cheek + 3.7 * nose + side * 2.1 * corner
        delta[:, 2] += 1.6 * cheek + 2.1 * nose
        delta[:, 1] += 2.5 * np.exp(-(x / 19)**2 - ((y - 6) / 6)**2) * front
    return delta


def author(source):
    raw = source.read_bytes()
    end = 20 + struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20:end])
    neutral = raw[end + 8:]
    binary = bytearray(neutral)
    meshes = {node["name"].removesuffix("-detail"): doc["meshes"][node["mesh"]] for node in doc["nodes"]}
    if meshes["Skin"]["extras"]["targetNames"] != ["blink_left", "blink_right"]:
        raise ValueError(f"{source}: pass the original blink-only v2 export")

    def positions(mesh):
        index = mesh["primitives"][0]["attributes"]["POSITION"]
        return read_array(doc, neutral, index).astype(float) * 1000

    skin = positions(meshes["Skin"])
    # These centreline vertices border the upper/lower lip on the common CharacterCreator topology.
    origin = (skin[552] + skin[558]) / 2
    assert abs(origin[0]) < .01 and 0 < skin[552, 1] - skin[558, 1] < 3
    eye_y = positions(meshes["Eyelashes"])[:, 1].mean() - origin[1]
    brow_y = positions(meshes["Eyebrows"])[:, 1].mean() - origin[1]

    def append_view(values):
        binary.extend(bytes(-len(binary) % 4))
        doc["bufferViews"].append({"buffer": 0, "byteOffset": len(binary), "byteLength": values.nbytes})
        binary.extend(values.tobytes())
        return len(doc["bufferViews"]) - 1

    for role in ("Skin", "Eyebrows", "Eyelashes", "Teeth", "Tongue"):
        mesh = meshes[role]
        pr = mesh["primitives"][0]
        points = positions(mesh) - origin
        jaw = None
        if role in ("Skin", "Teeth", "Tongue"):
            jaw = jaw_weights(role, points, read_array(doc, neutral, pr["indices"]).reshape(-1, 3))
        blink = None
        if role in ("Skin", "Eyelashes"):
            blink = sum(read_array(doc, neutral, target["POSITION"]) for target in pr["targets"]) * 1000
        names = mesh.setdefault("extras", {}).setdefault("targetNames", [])
        for pose in POSES:
            delta = face_delta(role, points, pose, jaw, blink, eye_y, brow_y)
            delta = np.round(delta, 3).astype("<f4") / 1000  # Micron precision keeps the neutral body sparse.
            assert not delta[points[:, 1] < -62].any() and np.isfinite(delta).all()
            rows = np.flatnonzero(delta.any(axis=1))
            if not len(rows):
                continue
            indices = append_view(rows.astype("<u2"))
            values = append_view(delta[rows])
            doc["accessors"].append({
                "componentType": 5126, "type": "VEC3", "count": len(points),
                "min": delta.min(axis=0).tolist(), "max": delta.max(axis=0).tolist(),
                "sparse": {"count": len(rows), "indices": {"bufferView": indices, "componentType": 5123},
                           "values": {"bufferView": values}},
            })
            names.append(pose)
            pr.setdefault("targets", []).append({"POSITION": len(doc["accessors"]) - 1})
        mesh["weights"] = [0] * len(names)
    assert set(POSES) <= set(meshes["Skin"]["extras"]["targetNames"])
    binary.extend(bytes(-len(binary) % 4))
    doc["buffers"][0]["byteLength"] = len(binary)
    header = json.dumps(doc, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    return (struct.pack("<4s4I", b"glTF", 2, 28 + len(header) + len(binary), len(header), 0x4E4F534A)
            + header + struct.pack("<I4s", len(binary), b"BIN\0") + binary)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path, help="directory containing the three blink-only GLBs")
    args = cli.parse_args()
    manifest_file = ASSETS / "manifest.json"
    manifest = json.loads(manifest_file.read_text())
    entries = [entry for entry in manifest["assets"] if entry["version"] == 2]
    # Check all neutral sources before replacing any model covered by the manifest.
    outputs = [author(args.source / Path(entry["url"]).name) for entry in entries]
    for entry, data in zip(entries, outputs):
        name = Path(entry["url"]).name
        (ASSETS / name).write_bytes(data)
        entry["sha256"] = hashlib.sha256(data).hexdigest()
        entry["modifications"] = entry["modifications"].replace(
            "and facial blink shapes", "and facial blink, expression and speech shapes")
        print(name, len(data), entry["sha256"])
    manifest_file.write_text(json.dumps(manifest, indent=2) + "\n")
