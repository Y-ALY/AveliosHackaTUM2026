"""Bake the CC0 CharacterCreator components into neutral, metre-scale exam GLBs.

Run with Blender 4.3+ and a pinned CharacterCreator checkout. See docs/PATIENT_ASSETS.md.
"""
import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "https://github.com/kblood/CharacterCreator/tree/852e48f316b90a0937234886630e4fb4cdfd1f78/output"
COMPONENTS = {
    "adult-exam": {
        "case": "wrist-fall", "height": 1.67, "hair": "braid01", "clothes": [("dress", "Dress")],
        "shape": {"gender_female": .82, "face_nose_width_decr": .23, "face_chin_decr": .22,
                  "face_eye_tilt_decr": .16, "face_mouth_width_incr": .17, "weight_min": .07},
        "skin": [1, .91, .83, 1], "iris": [.68, .86, 1, 1], "hair_tint": [.42, .24, .16, 1],
        "fabric": {"Dress": [.47, .89, .83, 1]},
    },
    "lena-exam": {
        "case": "ankle-twist", "height": 1.62, "hair": "ponytail01",
        "clothes": [("tshirt", "Top"), ("shorts", "Bottom")],
        "shape": {"gender_female": .65, "face_nose_length_decr": .22, "face_cheekbones_incr": .31,
                  "face_lips_incr": .19, "face_jaw_width_decr": .18, "face_eye_tilt_incr": .23,
                  "muscle_max": .11, "weight_min": .15},
        "skin": [.84, .59, .44, 1], "iris": [.43, .25, .13, 1], "hair_tint": [.24, .17, .13, 1],
        "fabric": {"Top": [1, .68, .47, 1], "Bottom": [.72, .82, 1, 1]},
    },
    "sam-exam": {
        "case": "shoulder-overhead", "height": 1.79, "hair": "short04",
        "clothes": [("shirt", "Top"), ("shorts", "Bottom")],
        "shape": {"gender_male": .83, "age_old": .16, "face_jaw_width_incr": .22,
                  "face_nose_width_incr": .24, "face_eye_size_decr": .22, "face_chin_incr": .13,
                  "face_cheekbones_incr": .12, "muscle_max": .19, "weight_max": .13},
        "skin": [.58, .38, .27, 1], "iris": [.38, .25, .14, 1], "hair_tint": [.38, .29, .24, 1],
        "fabric": {"Top": [.83, .99, .88, 1], "Bottom": [.77, .69, .57, 1]},
    },
}


def gltf_point(vector):
    """Blender Z-up to the export's Y-up, front +Z frame."""
    return [round(float(vector.x), 7), round(float(vector.z), 7), round(float(-vector.y), 7)]


def aim(rig, name, direction):
    bone = rig.pose.bones[name]
    matrix = bone.matrix.copy()
    rotation = (bone.tail - bone.head).rotation_difference(Vector(direction)).to_matrix().to_4x4()
    target = rotation @ matrix
    target.translation = matrix.translation
    bone.matrix = target
    bpy.context.view_layer.update()


def set_pose(rig, sidecar, shape):
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    offsets = {}
    for key, weight in shape.items():
        for name, (x, y, z) in sidecar["morphs"].get(key, {}).items():
            offsets[name] = offsets.get(name, Vector((0, 0, 0))) + Vector((x, -z, y)) * weight
    for bone in rig.data.edit_bones:
        bone.use_connect = False
    inverse = rig.matrix_world.inverted().to_3x3()
    for bone in rig.data.edit_bones:
        if bone.name in offsets:
            bone.translate(inverse @ offsets[bone.name])
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()

    for suffix, sign in [("l", 1), ("r", -1)]:
        aim(rig, f"upperarm_{suffix}", (sign * .33, .03, -.94))
        aim(rig, f"lowerarm_{suffix}", (sign * .15, -.13, -.98))
        aim(rig, f"thigh_{suffix}", (sign * .045, -.035, -.997))
        aim(rig, f"calf_{suffix}", (sign * .04, .045, -.998))


def import_component(source, component):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(source / f"{component}.glb"), import_pack_images=True)
    objects = set(bpy.context.scene.objects) - before
    rig = next(obj for obj in objects if obj.type == "ARMATURE")
    meshes = sorted((obj for obj in objects if obj.type == "MESH" and obj.parent == rig), key=lambda obj: obj.name)
    return rig, meshes


def params_for(obj, configured):
    shapes = obj.data.shape_keys
    if shapes:
        for key in shapes.key_blocks:
            key.value = 0
        for name, weight in configured.items():
            key = shapes.key_blocks.get(name)
            if key is not None:
                key.value = weight


def bake(obj, target_name, blinking, hidden_mask=0, sleeve_cut=None):
    dg = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(dg)
    mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True, depsgraph=dg)
    transform = evaluated.matrix_world.copy()
    mesh.transform(transform)
    if hidden_mask:
        zones = mesh.attributes.get("_CCZONE")
        if zones is None:
            raise RuntimeError("The skin mesh is missing clothing coverage data")
        hidden = [int(round(entry.value)) & hidden_mask for entry in zones.data]
        edit = bmesh.new()
        edit.from_mesh(mesh)
        bmesh.ops.delete(edit, geom=[face for face in edit.faces if all(hidden[v.index] for v in face.verts)],
                         context="FACES_ONLY")
        edit.to_mesh(mesh)
        edit.free()
    if sleeve_cut:
        z, x = sleeve_cut
        edit = bmesh.new()
        edit.from_mesh(mesh)
        for sign in [-1, 1]:
            sleeve = [face for face in edit.faces if sign * face.calc_center_median().x >= x]
            for elements in (edit.verts, edit.edges, edit.faces):
                elements.index_update()
            vertices = {vertex for face in sleeve for vertex in face.verts}
            edges = {edge for face in sleeve for edge in face.edges}
            pieces = [*sorted(vertices, key=lambda item: item.index), *sorted(edges, key=lambda item: item.index), *sleeve]
            bmesh.ops.bisect_plane(edit, geom=pieces, dist=.00001,
                                   plane_co=(0, 0, z), plane_no=(0, 0, 1))
            remove = [face for face in edit.faces if sign * face.calc_center_median().x >= x
                      and face.calc_center_median().z < z - .0001]
            bmesh.ops.delete(edit, geom=remove, context="FACES_ONLY")
        edit.to_mesh(mesh)
        edit.free()
    for item in list(mesh.attributes):
        if item.name.startswith("_"):
            mesh.attributes.remove(item)
    for material in mesh.materials:
        if material and target_name in {"Dress", "Top", "Bottom", "Hair"}:
            material.name = target_name
    baked = bpy.data.objects.new(target_name, mesh)
    bpy.context.collection.objects.link(baked)
    shape_keys = obj.data.shape_keys
    if blinking and shape_keys and shape_keys.key_blocks.get("blink_left"):
        baked.shape_key_add(name="Basis")
        for blink in ["blink_left", "blink_right"]:
            shape_keys.key_blocks[blink].value = 1
            bpy.context.view_layer.update()
            ev = obj.evaluated_get(dg)
            key = baked.shape_key_add(name=blink)
            for vertex, dst in zip(ev.data.vertices, key.data):
                dst.co = transform @ vertex.co
            shape_keys.key_blocks[blink].value = 0
            bpy.context.view_layer.update()
    return baked


def patch_materials(output, config):
    glb = output.read_bytes()
    length, = struct.unpack_from("<I", glb, 12)
    doc = json.loads(glb[20:20 + length])
    factors = {"Skin": config["skin"], "Iris": config["iris"], "Hair": config["hair_tint"], **config["fabric"]}
    for material in doc.get("materials", []):
        pbr = material.setdefault("pbrMetallicRoughness", {})
        name = material["name"]
        if name in factors:
            base = pbr.get("baseColorFactor", [1.0] * 4)
            pbr["baseColorFactor"] = [round(a * b, 5) for a, b in zip(base, factors[name])]
        if name == "Skin":
            pbr["roughnessFactor"] = .67
            pbr["metallicFactor"] = 0
        elif name == "Cornea":
            pbr["roughnessFactor"] = .12
    encoded = json.dumps(doc, separators=(",", ":")).encode()
    encoded += b" " * (-len(encoded) % 4)
    binary = glb[20 + length:]
    output.write_bytes(struct.pack("<4s4I", b"glTF", 2, 20 + len(encoded) + len(binary), len(encoded), 0x4E4F534A)
                       + encoded + binary)


def hitting(meshes, target, direction, offset=.19):
    direction = Vector(direction).normalized()
    origin = target + direction * offset
    hits = []
    for name, tree in meshes.items():
        loc, _, _, distance = tree.ray_cast(origin, -direction, offset + .1)
        if loc is not None:
            hits.append((distance, name, loc))
    if not hits:
        nearby = [(distance, name, loc) for name, tree in meshes.items()
                  for loc, _, _, distance in [tree.find_nearest(target, .075)] if loc is not None]
        if not nearby:
            raise RuntimeError(f"No visible surface near {target[:]}")
        _, _, nearest = min(nearby, key=lambda item: item[0])
        return hitting(meshes, nearest, direction, offset)
    _, node, point = min(hits, key=lambda item: item[0])
    return {"node": node, "point": gltf_point(point)}


def contact_sets(meshes, joints):
    regions = []
    clinical = {}

    def region(slug, title, target, direction=(0, -1, 0)):
        regions.append({"id": slug, "label": title, **hitting(meshes, target, direction)})

    torso = (joints["right"]["shoulder"] + joints["left"]["shoulder"]) / 2
    torso.z -= .18
    region("torso", "Torso", torso)
    region("head", "Head", torso + Vector((0, 0, .40)))
    for side, bones in joints.items():
        sign = 1 if side == "left" else -1
        direction = (sign, -.38, .08)
        wrist = bones["wrist"]
        ankle = bones["ankle"]
        shoulder = bones["shoulder"]
        region(f"{side}-wrist", f"{side.title()} wrist", wrist)
        region(f"{side}-ankle", f"{side.title()} ankle", ankle)
        region(f"{side}-shoulder", f"{side.title()} shoulder", shoulder + Vector((0, 0, -.025)))
        radial = wrist.lerp(bones["thumb"], .42)
        clinical[side] = {
            "wrist": hitting(meshes, radial, (sign * .42, .83, .19), .13),
            "ankle": hitting(meshes, ankle + Vector((0, -.015, -.012)), direction, .11),
            "shoulder": hitting(meshes, shoulder + Vector((0, 0, -.041)), direction, .15),
        }
    return regions, clinical


CALIBRATION = {
    "wrist-fall": [
        ("right-snuffbox-press", "right", "wrist", .023),
        ("left-radial-wrist-press", "left", "wrist", .023),
        ("right-wrist-extension", "right", "wrist", .070),
    ],
    "ankle-twist": [
        ("left-lateral-ankle-press", "left", "ankle", .028),
        ("right-lateral-ankle-press", "right", "ankle", .028),
        ("left-active-inversion", "left", "ankle", .080),
    ],
    "shoulder-overhead": [
        ("right-lateral-shoulder-press", "right", "shoulder", .052),
        ("right-active-overhead-raise", "right", "shoulder", .11),
    ],
}


def export_patient(source, assets, private, asset_id, config):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rig, body = import_component(source, "base_body")
    sidecar = json.loads((source / "base_body.joints.json").read_text())
    catalog = json.loads((source / "clothing.json").read_text())
    clothes = {key for key, _ in config["clothes"]}
    hidden_mask = 0
    for item in catalog["items"]:
        if item["id"] in clothes:
            for zone in item["hidesBodyZones"]:
                hidden_mask |= catalog["bodyZones"]["torso" if zone == "shirt" else zone]
    set_pose(rig, sidecar, config["shape"])
    joints = {}
    for side, suffix in [("left", "l"), ("right", "r")]:
        joints[side] = {
            name: rig.matrix_world @ rig.pose.bones[f"{bone}_{suffix}"].head
            for name, bone in [("shoulder", "upperarm"), ("elbow", "lowerarm"), ("wrist", "hand"),
                               ("thumb", "thumb_01"), ("ankle", "foot"), ("knee", "calf")]
        }
    for obj in body:
        params_for(obj, config["shape"])
    bpy.context.view_layer.update()
    exports = [bake(obj, "Skin" if obj.name == "Body" else obj.name + "-detail", obj.name in {"Body", "Eyelashes"},
                    hidden_mask if obj.name == "Body" else 0) for obj in body]
    for component, target in [(f"hair_{config['hair']}", "Hair"),
                              *((f"clothing_{key}", name) for key, name in config["clothes"])]:
        component_rig, pieces = import_component(source, component)
        set_pose(component_rig, sidecar, config["shape"])
        for obj in pieces:
            params_for(obj, config["shape"])
        bpy.context.view_layer.update()
        sleeve_cut = None
        if component == "clothing_shirt":
            sleeve_cut = (joints["left"]["elbow"].z + .022, joints["left"]["shoulder"].x * 1.29)
        exports.extend(bake(obj, target, False, sleeve_cut=sleeve_cut) for obj in pieces)
    # Remove hidden source objects from the built scene and normalize on the floor.
    for obj in list(bpy.context.scene.objects):
        if obj not in exports:
            bpy.data.objects.remove(obj, do_unlink=True)
    ground = min(vertex.co.z for vertex in exports[0].data.vertices)
    crown = max(vertex.co.z for vertex in exports[0].data.vertices)
    scale = config["height"] / (crown - ground)

    def normalize(point):
        return (point - Vector((0, 0, ground))) * scale

    bounds = [[], [], []]
    surfaces = {}
    for obj in exports:
        keys = obj.data.shape_keys
        if keys:
            for key in keys.key_blocks:
                for vertex in key.data:
                    vertex.co = normalize(vertex.co)
        for vertex in obj.data.vertices:
            vertex.co = normalize(vertex.co)
            for axis, value in enumerate(gltf_point(vertex.co)):
                bounds[axis].append(value)
        if obj.name in {"Skin", "Dress", "Top", "Bottom"}:
            obj.data.calc_loop_triangles()
            surfaces[obj.name] = BVHTree.FromPolygons([v.co[:] for v in obj.data.vertices],
                                                      [t.vertices[:] for t in obj.data.loop_triangles],
                                                      all_triangles=True)
        obj.select_set(True)
    joints = {side: {key: normalize(point) for key, point in values.items()} for side, values in joints.items()}
    regions, contacts = contact_sets(surfaces, joints)
    bpy.context.view_layer.objects.active = exports[0]
    path = assets / f"{asset_id}-v2.glb"
    bpy.ops.export_scene.gltf(filepath=str(path), use_selection=True, export_animations=False,
                              export_image_format="AUTO", export_extras=False, export_morph=True,
                              export_morph_normal=False, export_tangents=True, export_keep_originals=False)
    patch_materials(path, config)
    case = config["case"]
    landmark_file = private / f"{case}-v2.json"
    static_regions = []
    for finding, side, region, radius in CALIBRATION[case]:
        hit = contacts[side][region]
        static_regions.append({"finding_id": finding, "node": hit["node"], "center": hit["point"], "radius_m": radius})
        # Clinical contact may fall on the immediately adjacent garment or skin.
        # A movement is authorized by the anatomical region and matching side.
    landmark_file.write_text(json.dumps({
        "case": {"id": case, "version": 2}, "asset": {"id": asset_id, "version": 2},
        "mentor_review": "Neutral-pose mesh calibration. Review focal placement with Avelios faculty.",
        "regions": static_regions,
    }, indent=2) + "\n")
    top = max(bounds[1])
    return {
        "id": asset_id, "version": 2, "protocol": 2, "url": f"/assets/{path.name}", "format": "glb",
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "placeholder": False,
        "source": SOURCE, "author": "MakeHuman Community and Kasper Olesen, adapted for Avelios",
        "license": "CC0-1.0", "license_url": "https://creativecommons.org/publicdomain/zero/1.0/",
        "required_attribution": None,
        "modifications": "Original patient morph combinations, neutral exam pose, baked garment fit, material adjustments and facial blink shapes",
        "components": ["base_body", f"hair_{config['hair']}", *(f"clothing_{key}" for key, _ in config["clothes"])],
        "space": {"units": "meters", "up": "+Y", "front": "+Z", "patient_left": "+X"},
        "bounds": {"min": [min(axis) for axis in bounds], "max": [max(axis) for axis in bounds]},
        "cameras": {
            "face": {"target": [0, config["height"] - .145, .031],
                     "position": [.007, config["height"] - .128, .58], "fov_degrees": 36},
            "body": {"target": [0, top * .51, 0], "position": [0, top * .54, 2.95], "fov_degrees": 38},
        },
        "joints": {side: {key: gltf_point(point) for key, point in values.items() if key != "thumb"}
                   for side, values in joints.items()},
        "regions": regions,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Pinned CharacterCreator output/ directory")
    parser.add_argument("--only", choices=COMPONENTS.keys())
    parser.add_argument("--output", type=Path, default=ROOT / "assets")
    parser.add_argument("--landmarks", type=Path, default=ROOT / "backend" / "landmarks")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    args.output.mkdir(parents=True, exist_ok=True)
    args.landmarks.mkdir(parents=True, exist_ok=True)
    manifest_file = args.output / "manifest.json"
    manifest = json.loads(manifest_file.read_text() if manifest_file.exists() else (ROOT / "assets" / "manifest.json").read_text())
    for asset_id, config in COMPONENTS.items():
        if args.only and args.only != asset_id:
            continue
        manifest["assets"] = [entry for entry in manifest["assets"] if (entry["id"], entry["version"]) != (asset_id, 2)]
        manifest["assets"].append(export_patient(args.source, args.output, args.landmarks, asset_id, config))
    manifest_file.write_text(json.dumps(manifest, indent=2) + "\n")


main()
