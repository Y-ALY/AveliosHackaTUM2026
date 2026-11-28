"""Generate the neutral adult exam proxy as an uncompressed glTF 2.0 GLB."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parents[1]
SKIN = (193, 134, 102, 255)
SHIRT = (57, 105, 115, 255)
SHORTS = (49, 65, 78, 255)
SHOES = (65, 69, 70, 255)
HAIR = (60, 40, 34, 255)
LIPS = (130, 67, 62, 255)
EYE_WHITE = (240, 224, 212, 255)
PUPIL = (49, 36, 32, 255)
FACE_NODES = {"Head", "Hair", "Mouth", "Eyes", "Pupils", "Brows"}


def add(scene, node, parts, color):
    mesh = trimesh.util.concatenate(parts)
    mesh.visual = trimesh.visual.TextureVisuals(
        material=trimesh.visual.material.PBRMaterial(
            name=node, baseColorFactor=color, metallicFactor=0.0, roughnessFactor=0.85
        )
    )
    scene.add_geometry(mesh, node_name=node, geom_name=node)


def oval(center, scale, subdivisions=2):
    mesh = trimesh.creation.icosphere(subdivisions=subdivisions)
    mesh.apply_scale(scale)
    mesh.apply_translation(center)
    return mesh


def taper(start, end, profile, sections=24):
    """Loft elliptical rings along a limb. The third axis stays roughly front-facing."""
    start, end = np.asarray(start), np.asarray(end)
    direction = end - start
    longitudinal = direction / np.linalg.norm(direction)
    across = np.cross(longitudinal, [0, 0, 1])
    across /= np.linalg.norm(across)
    depth = np.cross(across, longitudinal)
    theta = 2 * np.pi * np.arange(sections) / sections
    rings = [
        start + fraction * direction
        + np.outer(np.cos(theta) * width, across)
        + np.outer(np.sin(theta) * thickness, depth)
        for fraction, width, thickness in profile
    ]
    vertices = np.vstack([*rings, start, end])
    faces = []
    for row in range(len(rings) - 1):
        for column in range(sections):
            a = row * sections + column
            b = row * sections + (column + 1) % sections
            faces.extend([(a, b, b + sections), (a, b + sections, a + sections)])
    last = (len(rings) - 1) * sections
    for column in range(sections):
        adjacent = (column + 1) % sections
        faces.extend([
            (len(vertices) - 2, adjacent, column),
            (len(vertices) - 1, last + column, last + adjacent),
        ])
    mesh = trimesh.Trimesh(vertices=vertices, faces=faces)
    mesh.fix_normals()
    return mesh


def build_scene():
    scene = trimesh.Scene(base_frame="PatientRoot")
    add(scene, "Torso", [taper(
        (0, .876, -.004), (0, 1.445, -.005),
        [(0, .139, .093), (.12, .159, .096), (.38, .135, .088),
         (.65, .160, .106), (.84, .186, .103), (.94, .167, .083), (1, .060, .050)],
    )], SHIRT)
    add(scene, "Neck", [oval((0, 1.472, -.005), (.057, .092, .057))], SKIN)
    add(scene, "Head", [
        oval((0, 1.618, .001), (.091, .120, .086), 3),
        oval((0, 1.572, .035), (.067, .063, .059)),
        oval((0, 1.609, .093), (.017, .035, .021)),
        oval((0, 1.594, .105), (.022, .013, .014)),
        oval((-.088, 1.607, .000), (.015, .027, .016)),
        oval(( .088, 1.607, .000), (.015, .027, .016)),
    ], SKIN)
    # The scalp cap leaves the brow and eyes visible from the front and sides.
    add(scene, "Hair", [
        oval((0, 1.673, -.018), (.094, .074, .088), 3),
        oval((0, 1.622, -.043), (.092, .093, .055)),
    ], HAIR)
    add(scene, "Mouth", [oval((0, 1.565, .093), (.029, .005, .006))], LIPS)
    eyes = [(-.034, 1.633, .079), (.034, 1.633, .079)]
    add(scene, "Eyes", [oval(center, (.022, .009, .009)) for center in eyes], EYE_WHITE)
    add(scene, "Pupils", [oval((x, y, .087), (.008, .008, .003)) for x, y, _ in eyes], PUPIL)
    add(scene, "Brows", [
        oval((x, 1.651, .075), (.024, .004, .005)) for x, _, _ in eyes
    ], HAIR)

    # Anatomical right is on the viewer's left for a camera at +Z.
    for side, sign in (("Right", -1), ("Left", 1)):
        def point(x, y, z=0):
            return (sign * x, y, z)

        shoulder, elbow, wrist = point(.169, 1.390), point(.258, 1.145), point(.324, .918)
        add(scene, side + "Sleeve", [taper(shoulder, point(.201, 1.305), [
            (0, .047, .057), (.38, .067, .064), (1, .057, .053),
        ])], SHIRT)
        add(scene, side + "UpperArm", [taper(point(.199, 1.310), elbow, [
            (0, .052, .048), (.42, .051, .048), (1, .035, .037),
        ])], SKIN)
        add(scene, side + "Forearm", [taper(elbow, wrist, [
            (0, .035, .037), (.20, .041, .034), (.68, .031, .027), (1, .025, .019),
        ])], SKIN)
        palm = taper(wrist, point(.349, .823), [
            (0, .025, .019), (.40, .038, .018), (.80, .036, .014), (1, .031, .012),
        ])
        fingers = [
            taper(point(.321 + offset, .833, .002), point(.332 + offset, bottom, .006), [
                (0, .008, .009), (.55, .0075, .0075), (.90, .006, .006), (1, .003, .003),
            ], sections=12)
            for offset, bottom in ((0, .762), (.017, .752), (.034, .758), (.050, .776))
        ]
        thumb = taper(point(.305, .891, .002), point(.277, .846, .009), [
            (0, .014, .014), (.55, .013, .011), (.9, .009, .008), (1, .005, .005),
        ], sections=16)
        add(scene, side + "Hand", [palm, thumb, *fingers], SKIN)

        hip, knee, ankle = point(.082, .954, -.006), point(.094, .498, .003), point(.106, .089)
        add(scene, side + "Shorts", [taper(hip, point(.090, .657), [
            (0, .092, .105), (.25, .098, .103), (.70, .080, .084), (1, .067, .072),
        ])], SHORTS)
        add(scene, side + "Thigh", [taper(point(.090, .667), knee, [
            (0, .064, .066), (.50, .057, .061), (1, .043, .045),
        ])], SKIN)
        add(scene, side + "Shin", [taper(knee, ankle, [
            (0, .043, .045), (.25, .050, .051), (.55, .043, .042), (1, .027, .031),
        ])], SKIN)
        add(scene, side + "Foot", [
            oval(point(.106, .049, .048), (.048, .049, .108), 3),
            oval(point(.106, .080, .012), (.040, .046, .053)),
        ], SHOES)
    return scene


def restyle(scene, skin, shirt, shorts, hair, face_scale):
    center = np.array([0, 1.622, .036])
    for node, mesh in scene.geometry.items():
        if node in FACE_NODES:
            mesh.apply_translation(-center)
            mesh.apply_scale(face_scale)
            mesh.apply_translation(center)
        if node == "Torso" or node.endswith("Sleeve"):
            mesh.visual.material.baseColorFactor = shirt
        elif node.endswith("Shorts"):
            mesh.visual.material.baseColorFactor = shorts
        elif node in {"Hair", "Brows", "Pupils"}:
            mesh.visual.material.baseColorFactor = hair
        elif node not in {"Mouth", "Eyes"} and not node.endswith("Foot"):
            mesh.visual.material.baseColorFactor = skin


def export_asset(scene, asset_id, output, modifications):
    filename = f"{asset_id}-v1.glb"
    encoded = trimesh.exchange.gltf.export_glb(scene, include_normals=True)
    (output / filename).write_bytes(encoded)
    bounds = np.round(scene.bounds, 4).tolist()
    return {
        "id": asset_id,
        "version": 1,
        "url": "/assets/" + filename,
        "format": "glb",
        "sha256": hashlib.sha256(encoded).hexdigest(),
        "placeholder": True,
        "source": "Original procedural mesh generated by scripts/generate_patient.py",
        "author": "AveliosHackaTUM2026 project contributors",
        "license": "CC0-1.0",
        "license_url": "https://creativecommons.org/publicdomain/zero/1.0/",
        "required_attribution": None,
        "modifications": modifications,
        "space": {"units": "meters", "up": "+Y", "front": "+Z", "patient_left": "+X"},
        "bounds": {"min": bounds[0], "max": bounds[1]},
        "cameras": {
            "face": {"target": [0, 1.622, .036], "position": [0, 1.638, .53], "fov_degrees": 35},
            "body": {"target": [0, .875, 0], "position": [0, .99, 3.0], "fov_degrees": 40},
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "assets")
    output = parser.parse_args().output
    output.mkdir(parents=True, exist_ok=True)
    assets = [export_asset(
        build_scene(), "adult-exam", output,
        "Original procedural geometry, with no third-party mesh or textures",
    )]
    for asset_id, palette, face_scale in [
        ("lena-exam", ((165, 104, 76, 255), (133, 76, 96, 255), (50, 57, 73, 255),
                      (42, 28, 26, 255)), (.94, .96, 1.02)),
        ("sam-exam", ((117, 72, 55, 255), (107, 114, 75, 255), (47, 55, 65, 255),
                     (33, 32, 31, 255)), (1.08, 1.02, .98)),
    ]:
        scene = build_scene()
        restyle(scene, *palette, face_scale)
        assets.append(export_asset(
            scene, asset_id, output,
            "Original procedural proxy with individual face proportions and colors",
        ))
    manifest = {"manifest_version": 1, "assets": assets}
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
