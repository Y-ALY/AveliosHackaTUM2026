"""Generate the three original, expressive glTF 2.0 patient models."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parents[1]
SHOES = (65, 69, 70, 255)
EXPRESSIONS = ("guarded", "open", "distressed", "wince")
POSES = (*EXPRESSIONS, "jawOpen", "blink")
# Artist colors in sRGB, facial proportions around the existing portrait camera.
PATIENTS = {
    "adult-exam": ((210, 156, 125), (59, 116, 124), (49, 65, 78), (89, 53, 41),
                   (118, 90, 62), (1., 1., 1.)),
    "lena-exam": ((177, 120, 91), (139, 82, 105), (56, 60, 79), (51, 35, 37),
                  (94, 60, 42), (.94, .96, 1.02)),
    "sam-exam": ((142, 93, 71), (105, 117, 80), (50, 59, 69), (48, 40, 36),
                 (78, 54, 39), (1.08, 1.02, .98)),
}


def linear_rgba(rgb):
    srgb = np.clip(rgb, 0, 255) / 255.
    linear = np.where(srgb <= .04045, srgb / 12.92, ((srgb + .055) / 1.055) ** 2.4)
    return np.concatenate((np.rint(linear * 255), np.full_like(linear[..., :1], 255)), axis=-1).astype("u1")


def add(scene, node, parts, color, roughness=.85):
    mesh = trimesh.util.concatenate(parts)
    mesh.visual = trimesh.visual.TextureVisuals(
        material=trimesh.visual.material.PBRMaterial(
            name=node, baseColorFactor=linear_rgba(color[:3]), metallicFactor=0.0, roughnessFactor=roughness
        )
    )
    scene.add_geometry(mesh, node_name=node, geom_name=node)
    return mesh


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


def build_body(skin, shirt, shorts):
    scene = trimesh.Scene(base_frame="PatientRoot")
    add(scene, "Torso", [taper(
        (0, .876, -.004), (0, 1.445, -.005),
        [(0, .139, .093), (.12, .159, .096), (.38, .135, .088),
         (.65, .160, .106), (.84, .186, .103), (.94, .167, .083), (1, .060, .050)],
    )], shirt, .94)
    add(scene, "Neck", [oval((0, 1.472, -.005), (.057, .092, .057))], skin, .60)

    # Anatomical right is on the viewer's left for a camera at +Z.
    for side, sign in (("Right", -1), ("Left", 1)):
        def point(x, y, z=0):
            return (sign * x, y, z)

        shoulder, elbow, wrist = point(.169, 1.390), point(.258, 1.145), point(.324, .918)
        add(scene, side + "Sleeve", [taper(shoulder, point(.201, 1.305), [
            (0, .047, .057), (.38, .067, .064), (1, .057, .053),
        ])], shirt, .94)
        add(scene, side + "UpperArm", [taper(point(.199, 1.310), elbow, [
            (0, .052, .048), (.42, .051, .048), (1, .035, .037),
        ])], skin, .60)
        add(scene, side + "Forearm", [taper(elbow, wrist, [
            (0, .035, .037), (.20, .041, .034), (.68, .031, .027), (1, .025, .019),
        ])], skin, .60)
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
        add(scene, side + "Hand", [palm, thumb, *fingers], skin, .60)

        hip, knee, ankle = point(.082, .954, -.006), point(.094, .498, .003), point(.106, .089)
        add(scene, side + "Shorts", [taper(hip, point(.090, .657), [
            (0, .092, .105), (.25, .098, .103), (.70, .080, .084), (1, .067, .072),
        ])], shorts, .93)
        add(scene, side + "Thigh", [taper(point(.090, .667), knee, [
            (0, .064, .066), (.50, .057, .061), (1, .043, .045),
        ])], skin, .60)
        add(scene, side + "Shin", [taper(knee, ankle, [
            (0, .043, .045), (.25, .050, .051), (.55, .043, .042), (1, .027, .031),
        ])], skin, .60)
        add(scene, side + "Foot", [
            oval(point(.106, .049, .048), (.048, .049, .108), 3),
            oval(point(.106, .080, .012), (.040, .046, .053)),
        ], SHOES)
    return scene


def surface(x, y, z, rgb, *, wrap=False, omit=None):
    """Triangulate a colored parametric surface, optionally leaving an opening."""
    vertices = np.stack(np.broadcast_arrays(x, y, z), axis=-1)
    rows, cols, _ = vertices.shape
    a = (np.arange(rows - 1)[:, None] * cols + np.arange(cols if wrap else cols - 1))
    b = a + 1
    if wrap:
        b[:, -1] -= cols
    if omit is not None:
        a, b = a[~omit], b[~omit]
    faces = np.stack((a, b, a + cols, b, b + cols, a + cols), axis=-1).reshape(-1, 3)
    colors = np.broadcast_to(rgb, vertices.shape).reshape(-1, 3)
    mesh = trimesh.Trimesh(vertices.reshape(-1, 3), faces, vertex_colors=linear_rgba(colors))
    mesh.update_faces(mesh.nondegenerate_faces())
    mesh.remove_unreferenced_vertices()
    return mesh


def expression_delta(pose, role, vertices, lip_width, eye_half, front_z):
    """Displacements in facial millimeters. A shared field keeps the lip/skin border sewn."""
    x, y, z = vertices.T
    delta = np.zeros_like(vertices)
    side = np.sign(x)
    outer = np.clip((np.abs(x) - 15) / 41, 0, 1)
    if role == "brow":
        inner_lift, tail_lift, squeeze = {
            "guarded": (-5, -.5, 2.8), "open": (3.2, 4.3, -.9),
            "distressed": (9, -3.5, 2.3), "wince": (-6, -4, 3),
        }[pose]
        delta[:, 0] = -side * squeeze * (1 - .55 * outer)
        delta[:, 1] = inner_lift * (1 - outer) + tail_lift * outer
        if pose == "wince":
            delta[:, 1] -= 3 * (side < 0)
        delta[:, 2] = front_z(x + delta[:, 0], y + delta[:, 1]) - front_z(x, y)
    elif role in ("eye", "lid"):
        aperture = {"guarded": .73, "open": 1.09, "distressed": 1.28,
                    "wince": np.where(x < 0, .12, .36), "blink": 0.}[pose]
        arch = np.maximum(1 - ((np.abs(x) - 34) / eye_half) ** 2, 0) ** .8
        height = y - 7 - .055 * (np.abs(x) - 34)
        movement = height
        if role == "lid":
            rim = np.clip(height, -4.6 * arch, 6.8 * arch)
            movement = rim * np.exp(-np.abs(height - rim) / 6)
        delta[:, 1] = (aperture - 1) * movement
        delta[:, 2] = front_z(x, y + delta[:, 1]) - front_z(x, y)
        if role == "eye":
            delta[:, 2] += np.minimum(aperture - 1, 0) * .72 * (z - front_z(x, y))
    elif role in ("skin", "upper", "lower"):
        width, corner_lift, opening = {
            "guarded": (-2, -1.8, -.25), "open": (4.3, 5.6, 1.3),
            "distressed": (1.2, -5.3, 5.5), "wince": (2.7, -3, 3.8),
            "jawOpen": (0, 0, 15.5),
        }[pose]
        u = np.abs(x) / lip_width
        seam = -57 + 1.3 * np.minimum(u, 1) ** 2
        relative_y = y - seam
        front = np.clip((z - 24) / 36, 0, 1)
        around = np.exp(-(relative_y / 18) ** 2 - ((u - .93) / .55) ** 2) * front
        delta[:, 0] = side * width * around
        delta[:, 1] = corner_lift * around
        if pose == "wince":
            delta[:, 1] += 3.8 * side * around
        lower = (relative_y < 0) if role == "skin" else (role == "lower")
        lip = np.maximum(1 - u ** 2, 0) * np.exp(-(relative_y / 26) ** 2)
        chin = .48 * np.clip(-relative_y / 30, 0, 1) * np.exp(-(x / 58) ** 4)
        delta[:, 1] += opening * front * (lip * np.where(lower, -1., .10) - chin)
        delta[:, 2] -= opening * front * (.20 * lip * lower + .45 * chin)
    return delta


def build_face(scene, patient, skin, hair, iris, proportions):
    # Model in millimeters around eye level, then place all pieces in the exam's meter space.
    skin, hair, iris = (np.array(color, dtype=float) for color in (skin, hair, iris))
    nora, sam = patient == "adult-exam", patient == "sam-exam"
    sections = 128
    angle = 2 * np.pi * np.arange(sections)[None, :] / sections
    nodes = {name: [] for name in ("Head", "Hair", "Mouth", "Eyes", "Pupils", "Brows")}

    # Silhouette sections are (height, half-width, frontal depth, rear depth).
    profile = np.array([
        (-109, 0, 34, -34), (-105, 23, 60, -11), (-96, 39, 73, 14),
        (-82, 54, 78, 39), (-67, 65, 78, 55), (-57, 70, 80, 64),
        (-42, 75, 79, 73), (-24, 81, 77, 84), (-5, 85, 75, 88),
        (10, 86, 77, 90), (30, 85, 82, 90), (55, 83, 80, 85),
        (76, 77, 71, 78), (94, 65, 57, 67), (107, 46, 40, 49),
        (114, 25, 20, 28), (116, 0, -4, 4),
    ], dtype=float)
    if sam:
        profile[2:7, 1] += [4, 6, 3, 2, 1]
    # Cubic Hermite interpolation keeps cheek and forehead highlights continuous between sections.
    heights = profile[:, 0]
    slopes = np.gradient(profile[:, 1:], heights, axis=0)

    def section(y, column):
        y = np.clip(y, heights[0], heights[-1])
        i = np.clip(np.searchsorted(heights, y) - 1, 0, len(heights) - 2)
        step = heights[i + 1] - heights[i]
        t = (y - heights[i]) / step
        return ((1 + 2 * t) * (1 - t) ** 2 * profile[i, column]
                + t * (1 - t) ** 2 * step * slopes[i, column - 1]
                + (3 - 2 * t) * t ** 2 * profile[i + 1, column]
                + (t - 1) * t ** 2 * step * slopes[i + 1, column - 1])

    def radius(y):
        return section(y, 1)
    lip_columns = 9 if sam else 8
    lip_width = radius(-57) * np.sin(angle[0, lip_columns])

    def face_depth(x, y, cosine):
        front = section(y, 2)
        back = section(y, 3)
        depth = (front - back) / 2 + (front + back) / 2 * cosine
        # Seat the eyes below the brow ridges, model cheeks, bridge, tip and nasal wings.
        ax = np.abs(x)
        relief = (6.5 * np.exp(-((ax - 50) / 23) ** 2 - ((y + 17) / 17) ** 2)
                  - 7 * np.exp(-((ax - 34) / 18) ** 2 - ((y - 7) / 12) ** 2)
                  + 4 * np.exp(-((ax - 32) / 26) ** 2 - ((y - 26) / 8) ** 2)
                  + 17 * np.exp(-(x / 11) ** 2 - ((y + 7) / 28) ** 2)
                  + 28 * np.exp(-(x / (13 if sam else 11)) ** 2 - ((y + 26) / 10) ** 2)
                  + 12 * np.exp(-((ax - (13 if sam else 10)) / 6) ** 2 - ((y + 30) / 6) ** 2)
                  + 3 * np.exp(-((ax - 4) / 2.8) ** 2 - ((y + 44) / 8) ** 2))
        return depth + np.clip(cosine, 0, 1) ** 2 * relief

    def front_z(x, y):
        return face_depth(x, y, np.sqrt(np.maximum(1 - (x / np.maximum(radius(y), 1)) ** 2, 0)))

    def skin_tone(x, y, cosine):
        cheek = np.exp(-((np.abs(x) - 50) / 24) ** 2 - ((y + 19) / 17) ** 2)
        nostril = np.exp(-((np.abs(x) - (10 if sam else 8)) / 3.7) ** 2 - ((y + 33) / 2.4) ** 2)
        return skin + np.clip(cosine, 0, 1)[..., None] * (
            cheek[..., None] * [4, -11, -9] - nostril[..., None] * [68, 51, 42])

    # Leave an actual opening between the upper and lower face. Lip strips share its outline.
    rings = np.unique(np.r_[np.arange(-109, -64, 4), -65, -57, np.arange(-48, 116, 3), 116])
    split = int(np.searchsorted(rings, -57))
    rings = np.insert(rings, split, -57)[:, None]
    x = radius(rings) * np.sin(angle)
    y = np.broadcast_to(rings, x.shape).copy()
    u = np.clip(x[split] / lip_width, -1, 1)
    fullness = np.maximum(1 - u ** 2, 0) * (np.cos(angle[0]) > 0)
    seam = -57 + 1.3 * np.minimum(np.abs(u), 1) ** 2
    lower_rim = seam - 7 * fullness
    upper_rim = seam + (5 + 2.3 * np.exp(-((np.abs(u) - .29) / .17) ** 2)) * fullness
    y[split], y[split + 1] = lower_rim, upper_rim
    z = face_depth(x, y, np.cos(angle))
    omit = np.zeros((len(y) - 1, sections), dtype=bool)
    omit[split, np.arange(-lip_columns, lip_columns)] = True
    nodes["Head"].append((surface(x, y, z, skin_tone(x, y, np.cos(angle)), wrap=True, omit=omit), "skin"))
    for sign in (-1, 1):
        ear = oval((sign * 83, -7, -3), (13, 22, 11), 3)
        ex, ey, ez = ear.vertices.T
        hollow = np.exp(-((ex * sign - 91) / 5) ** 2 - ((ey + 6) / 12) ** 2 - ((ez - 2) / 8) ** 2)
        ear.visual.vertex_colors = linear_rgba(skin - hollow[:, None] * [31, 29, 23])
        nodes["Head"].append((ear, "fixed"))

    columns = np.arange(-lip_columns, lip_columns + 1)
    lx, g, mid = x[split, columns][None, :], fullness[columns], seam[columns]
    lip = skin * [.82, .65, .68] + [7, 0, 3]
    for upper in (True, False):
        edge = (upper_rim if upper else lower_rim)[columns]
        inner = mid + (.35 if upper else -.35) * g
        v = np.linspace(0, 1, 6)[:, None]
        ly = (1 - v) * edge + v * inner
        # Both lip surfaces roll forward and turn inward at the wet edge.
        lz = front_z(lx, ly) + g * (3.8 * np.sin(np.pi * v) + 2.3 * v)
        lz[0] = z[split + int(upper), columns]
        tint = (lip + (1 - v[..., None]) ** 6 * (skin - lip) * .72
                + np.sin(np.pi * v)[..., None] * ([4, 0, 1] if upper else [15, 11, 12]))
        order = slice(None, None, -1 if upper else 1)
        nodes["Mouth"].append((surface(lx, ly[order], lz[order], tint[order]), "upper" if upper else "lower"))

    # Recessed oral surface with an upper dental arch and tongue visible through the moving gap.
    ox = np.linspace(-1, 1, 35)[None, :] * (lip_width + 7)
    oy = np.linspace(-83, -48, 29)[:, None] + np.zeros_like(ox)
    cup = np.maximum(1 - (ox / (lip_width + 7)) ** 2 - ((oy + 63) / 20) ** 2, 0)
    oz = front_z(ox, oy) - 5 - 8 * cup
    cavity = np.broadcast_to([52., 26., 33.], (*oy.shape, 3)).copy()
    tongue = np.exp(-(ox / 17) ** 4 - ((oy + 76) / 4.5) ** 2)
    cavity += tongue[..., None] * [64, 29, 30]
    tooth = np.clip((-56 - oy) / 1.2, 0, 1) * np.clip((oy + 61 - (ox / 14) ** 2) / 1.2, 0, 1)
    cavity += tooth[..., None] * [146, 153, 139]
    nodes["Mouth"].append((surface(ox, oy, oz, cavity), "fixed"))

    eye_half = 18 if nora else (17 if sam else 18.5)
    for sign in (-1, 1):
        ex = 34 * sign + np.linspace(-eye_half, eye_half, 37)[None, :]

        def eyelids(x):
            t = (x - 34 * sign) / eye_half
            arch = np.maximum(1 - t ** 2, 0) ** .8
            middle = 7 + .055 * (np.abs(x) - 34)
            return middle - 4.6 * arch, middle + 6.8 * arch

        def eye_z(x, y):
            low, high = eyelids(x)
            return front_z(x, y) + 1.6 + .11 * np.maximum((y - low) * (high - y), 0)

        low, high = eyelids(ex)
        ev = np.linspace(0, 1, 11)[:, None]
        ey = low + ev * (high - low)
        nodes["Eyes"].append((surface(ex, ey, eye_z(ex, ey), [224, 213, 197]), "eye"))
        for upper in (True, False):
            v = np.array([0, .12, .28, .5, .78, 1])[:, None]
            arch = np.maximum(1 - ((ex - 34 * sign) / eye_half) ** 2, 0) ** .6
            edge = high - .5 * arch if upper else low + .25 * arch
            ey = edge + (6.4 if upper else -4.8) * v * arch
            ez = front_z(ex, ey) + (1 - v) ** 2 * (3 + 2.2 * arch * v) - .12
            colors = [hair * .74 if upper else skin * .76, hair * .81 if upper else skin * .84,
                      skin * [.94, .86, .84], skin * 1.015, skin * [.97, .94, .91], skin]
            order = slice(None, None, 1 if upper else -1)
            nodes["Eyes"].append((surface(ex, ey[order], ez[order], np.array(colors)[order, None, :]), "lid"))

        # A layered iris follows the eye curvature and is clipped by the upper/lower lid.
        theta = 2 * np.pi * np.arange(48)[None, :] / 48
        for dx, dy, radii, ring_colors, offset in [
            (0, .4, [7.4, 6.6, 4.6, 3.65, 3.4, 0],
             [iris * .43, iris * .85, iris * 1.16, iris * 1.05, [31, 26, 25], [25, 22, 22]], .4),
            (-1.85, 2.65, [1.18, 0], [[225, 221, 208], [255, 253, 242]], .85),
        ]:
            r = np.asarray(radii)[:, None]
            ix = 34 * sign + dx + r * np.cos(theta)
            iy = 7 + dy + r * np.sin(theta)
            ilow, ihigh = eyelids(ix)
            iy = np.clip(iy, ilow + .12, ihigh - .12)
            nodes["Pupils"].append((surface(ix, iy, eye_z(ix, iy) + offset,
                                            np.array(ring_colors)[:, None, :], wrap=True), "eye"))

        bx = np.linspace(14, 55, 32)[None, :]
        bt = (bx - 14) / 41
        center = 28 + (5.0 if nora else 3.9) * np.sin(np.pi * bt) - 4 * bt
        thickness = (.65 + (3.2 if sam else 2.6) * (1 - bt)) * np.sin(np.pi * bt) ** .35
        bx = bx * sign
        bv = np.linspace(-1, 1, 5)[:, None]
        by = center + bv * thickness
        bz = front_z(bx, by) + 1.7 + 1.1 * (1 - bv ** 2)
        nodes["Brows"].append((surface(bx[:, ::sign], by[:, ::sign], bz[:, ::sign], hair * .78), "brow"))

    # A swept bob, a low gathered bun, and a textured short crop have different silhouettes.
    theta = np.linspace(-np.pi, np.pi, 168, endpoint=False)[None, :]
    v = np.linspace(0, 1, 47)[:, None]
    front = np.cos(theta)
    if nora:
        hem = (-61 + 121 / (1 + np.exp(-8 * (front - .48))) + 8 * np.sin(2 * theta + .25)
               - 21 * np.exp(-((theta + .40) / .52) ** 2) + 9 * np.exp(-((theta - .4) / .26) ** 2))
    elif sam:
        hem = (-22 + 81 / (1 + np.exp(-5 * (front - .21))) - 5 * np.cos(3 * theta)
               + 1.2 * np.sin(32 * theta + 2 * np.sin(5 * theta))
               - 12 * np.exp(-((np.abs(theta) - 1.38) / .14) ** 2))
    else:
        hem = (-42 + 117 / (1 + np.exp(-5 * (front - .25))) - 15 * np.sin(theta + .3)
               - 7 * np.exp(-((theta - .02) / .28) ** 2))
    hy = hem + (125 - hem) * np.sin(v * np.pi / 2)
    phase = theta + (1.1 if nora else -.62) * v + .17 * np.sin(3 * theta + 4 * v)
    if sam:
        ridges = (np.sin(30 * theta + 3 * np.sin(7 * theta) + 8 * v) *
                  np.sin(35 * v + np.cos(8 * theta))) ** 2
    else:
        ridges = .65 * np.cos(18 * phase) + .35 * np.cos(36 * phase + .5)
    radial = np.sqrt(np.clip(1 - ((hy - 32) / 93) ** 2, 0, 1))
    # The bob hangs past the jaw at the sides. The gathered style tapers toward the nape.
    skirt = (np.clip((42 - hy) / 75, 0, 1) * (16 if nora else 1))
    hx = (98 * radial + skirt + 1.8 * ridges * radial) * np.sin(theta)
    hz = -5 + (101 * radial + skirt * .42 + 1.8 * ridges * radial) * front
    # Taper into the scalp along the hairline, leaving the longer bob free around the jaw.
    fit = np.exp(-(v / .20) ** 2) * (.83 if sam else (.3 if nora else .58) + .35 * np.maximum(front, 0))
    hx += fit * (radius(hy) * np.sin(theta) - hx)
    hz += fit * (face_depth(radius(hy) * np.sin(theta), hy, front) - hz)
    gloss = (ridges * (13 if sam else 11) + 4 * np.cos(phase - 1.1)) * radial
    hair_color = hair + gloss[..., None] * [1.15, .90, .76]
    # Turn the hairline underneath the cap so the rim reads in profile as well.
    hx = np.vstack([hx[0] * .87, hx])
    hy = np.vstack([hy[0] + 1.5, hy])
    hz = np.vstack([hz[0] * .86, hz])
    hair_color = np.concatenate([hair_color[:1] * .88, hair_color])
    nodes["Hair"].append((surface(hx, hy, hz, hair_color, wrap=True), "fixed"))
    if not (nora or sam):
        bun = oval((0, 1, -78), (42, 45, 29), 4)
        bx, by, bz = bun.vertices.T
        swirl = np.sin(16 * np.arctan2(by, bx) + bz / 7)
        bun.visual.vertex_colors = linear_rgba(hair + swirl[:, None] * [8, 5, 4])
        nodes["Hair"].append((bun, "fixed"))

    scale = np.asarray(proportions) * .001
    for name, pieces in nodes.items():
        colors = np.concatenate([mesh.visual.vertex_colors for mesh, _ in pieces])
        roughness = {"Head": .60, "Hair": .64, "Eyes": .45, "Pupils": .32, "Mouth": .57, "Brows": .85}[name]
        mesh = add(scene, name, [part for part, _ in pieces], (255, 255, 255), roughness)
        mesh.visual.vertex_attributes["color"] = colors
        # Pass float VEC3s through the exporter as custom attributes, rewired below to morphs.
        poses = () if name == "Hair" else EXPRESSIONS
        if name in ("Head", "Mouth"):
            poses += ("jawOpen",)
        elif name in ("Eyes", "Pupils"):
            poses += ("blink",)
        for pose in poses:
            delta = np.concatenate([expression_delta(pose, role, part.vertices, lip_width, eye_half, front_z)
                                    for part, role in pieces]) * scale
            assert np.isfinite(delta).all() and np.any(delta), (patient, name, pose)
            mesh.vertex_attributes["_" + pose] = delta.astype("<f4")
        mesh.apply_scale(scale)
        mesh.apply_translation([0, 1.622, .036 * (1 - proportions[2])])


def wire_morph_targets(tree):
    for mesh in tree["meshes"]:
        primitive, = mesh["primitives"]
        attributes = primitive["attributes"]
        names = [pose for pose in POSES if "_" + pose in attributes]
        if names:
            primitive["targets"] = [{"POSITION": attributes.pop("_" + pose)} for pose in names]
            mesh["extras"]["targetNames"] = names
            mesh["weights"] = [0.] * len(names)


def export_asset(scene, asset_id, output):
    filename = f"{asset_id}-v1.glb"
    encoded = trimesh.exchange.gltf.export_glb(scene, include_normals=True, tree_postprocessor=wire_morph_targets)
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
        "modifications": "Original sculpted procedural face, hair, PBR colors and expression morphs on the v1 exam body",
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
    assets = []
    for asset_id, (skin, shirt, shorts, hair, iris, proportions) in PATIENTS.items():
        scene = build_body(skin, shirt, shorts)
        build_face(scene, asset_id, skin, hair, iris, proportions)
        assets.append(export_asset(scene, asset_id, output))
    manifest = {"manifest_version": 1, "assets": assets}
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
