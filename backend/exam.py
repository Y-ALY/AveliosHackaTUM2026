import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

import numpy as np
import trimesh
from pydantic import BaseModel, Field

from .casebook import Case, Casebook, Finding
from .models import AssetRef, ExamRequest, ExamTurn, Identifier, Maneuver, Movement, Point, Regional, Reply, Side

SURFACE_TOLERANCE_M = .002
MANEUVERS: dict[str, Maneuver] = {
    "wrist": "wrist_extension",
    "ankle": "ankle_inversion",
    "shoulder": "overhead_raise",
}
NODE_REGIONS = {
    "Sleeve": "shoulder",
    "UpperArm": "upper arm",
    "Forearm": "forearm",
    "Hand": "hand",
    "Shorts": "upper leg",
    "Thigh": "thigh",
    "Shin": "lower leg",
    "Foot": "foot",
}


class Landmark(BaseModel):
    finding_id: Identifier
    node: str
    center: Point
    radius_m: float = Field(gt=0, le=.2)


class LandmarkMap(BaseModel):
    case: AssetRef
    asset: AssetRef
    mentor_review: str
    regions: list[Landmark]


class ExamInputError(ValueError):
    pass


@dataclass(frozen=True)
class ExamRecord:
    turn: ExamTurn
    request: ExamRequest
    finding: Finding | None


@dataclass
class Surface:
    triangles: np.ndarray
    minimums: np.ndarray
    maximums: np.ndarray

    @classmethod
    def from_node(cls, scene: trimesh.Scene, node: str):
        transform, geometry_name = scene.graph[node]
        mesh = scene.geometry[geometry_name]
        points = trimesh.transform_points(mesh.vertices, transform)
        triangles = points[mesh.faces]
        if not len(triangles) or not np.isfinite(triangles).all():
            raise ValueError(f"Invalid surface for {node}")
        return cls(triangles, triangles.min(axis=1), triangles.max(axis=1))

    def contains(self, point: np.ndarray) -> bool:
        tolerance = SURFACE_TOLERANCE_M
        nearby = np.all(
            (self.minimums - tolerance <= point) & (point <= self.maximums + tolerance),
            axis=1,
        )
        triangles = self.triangles[nearby]
        if not len(triangles):
            return False
        candidates = trimesh.triangles.closest_point(triangles, np.broadcast_to(point, (len(triangles), 3)))
        return bool(np.any(np.linalg.norm(candidates - point, axis=1) <= tolerance))


def label(node: str, point: np.ndarray) -> tuple[Side, str]:
    if node == "Neck":
        return "midline", "neck"
    if node == "Torso":
        return "midline", "torso"
    if not node.startswith(("Right", "Left")):
        return "midline", "head"
    side: Side = "right" if node.startswith("Right") else "left"
    part = node.removeprefix(side.title())
    # These broad labels apply to either side, regardless of the case or finding.
    if part in ("Hand", "Forearm") and .875 <= point[1] <= .965:
        return side, "wrist"
    if part in ("Shin", "Foot") and .068 <= point[1] <= .153:
        return side, "ankle"
    return side, NODE_REGIONS[part]


class ExamResolver:
    def __init__(self, assets: Path, landmarks: Path, casebook: Casebook):
        manifest = json.loads((assets / "manifest.json").read_text(encoding="utf-8"))
        self.procedures = casebook.procedures
        self.surfaces: dict[tuple[str, int], dict[str, Surface]] = {}
        self.landmarks: dict[tuple[str, int], list[tuple[Landmark, Finding]]] = {}
        for asset in manifest["assets"]:
            key = (asset["id"], asset["version"])
            file = assets / asset["url"].rsplit("/", 1)[-1]
            if hashlib.sha256(file.read_bytes()).hexdigest() != asset["sha256"]:
                raise ValueError(f"Asset checksum mismatch for {key}")
            scene = trimesh.load_scene(file, process=False)
            self.surfaces[key] = {
                node: Surface.from_node(scene, node) for node in scene.graph.nodes_geometry
            }
        for file in sorted(landmarks.glob("*.json")):
            mapping = LandmarkMap.model_validate_json(file.read_text(encoding="utf-8"))
            key = (mapping.case.id, mapping.case.version)
            case = casebook.cases[key]
            if mapping.asset != case.asset or key in self.landmarks:
                raise ValueError(f"Invalid or duplicate landmark map for {key}")
            surfaces = self.surfaces[(case.asset.id, case.asset.version)]
            findings = {finding.id: finding for finding in case.findings}
            pairs = []
            for region in mapping.regions:
                finding = findings[region.finding_id]
                point = np.asarray(region.center)
                site = label(region.node, point)
                if not surfaces[region.node].contains(point) or site[0] != finding.side:
                    raise ValueError(f"Landmark surface or side mismatch for {region.finding_id}")
                option = self.procedures.get(finding.option_id)
                if (option is None or (option.side, option.site) != site
                        or (option.action, option.maneuver) != (finding.action, finding.maneuver)):
                    raise ValueError(f"Menu procedure must match the calibrated test for {region.finding_id}")
                pairs.append((region, finding))
            if {finding.id for _, finding in pairs} != findings.keys():
                raise ValueError(f"Incomplete landmark map for {key}")
            self.landmarks[key] = pairs
        if self.landmarks.keys() != casebook.cases.keys():
            raise ValueError("Every published case version requires a landmark map")

    def resolve(self, case: Case, request: ExamRequest, sequence: int) -> ExamRecord:
        if request.asset != case.asset:
            raise ExamInputError("Asset ID or version does not match this session")
        if isinstance(request, Regional):
            procedure = self.procedures.get(request.option_id)
            if procedure is None:
                raise ExamInputError("Unknown exam option")
            finding = next((item for item in case.findings if item.option_id == procedure.id), None)
            observation = case.measurements[procedure.vital] if procedure.vital else procedure.finding
            turn = ExamTurn(
                sequence=sequence, event_id=uuid4(), action=procedure.action, option_id=procedure.id, maneuver=procedure.maneuver,
                side=procedure.side, region=procedure.site or procedure.region,
                reply=finding.patient_reply() if finding else procedure.reply,
                finding=finding.finding if finding else observation, vital=procedure.vital, sound=procedure.sound,
            )
            return ExamRecord(turn, request, finding)
        surface = self.surfaces[(case.asset.id, case.asset.version)].get(request.node)
        point = np.asarray(request.point)
        if surface is None or not surface.contains(point):
            raise ExamInputError("Hit is not on a known patient surface")
        side, region_label = label(request.node, point)
        maneuver = request.maneuver if isinstance(request, Movement) else None
        if maneuver and MANEUVERS.get(region_label) != maneuver:
            raise ExamInputError("Select the body region that matches the movement")
        matches = []
        for region, finding in self.landmarks[(case.id, case.version)]:
            if region.node != request.node or (finding.action, finding.maneuver) != (request.action, maneuver):
                continue
            distance = float(np.linalg.norm(point - region.center))
            if distance <= region.radius_m:
                matches.append((distance, finding))
        closest = min(matches, key=lambda candidate: (candidate[0], candidate[1].id), default=None)
        finding = closest[1] if closest else None
        if finding:
            reply = finding.patient_reply()
        elif maneuver:
            reply = Reply(text="I can move it like that. It doesn't hurt.", pain_score=0)
        else:
            reply = Reply(text="I can feel you pressing, but that doesn't hurt.", pain_score=0)
        turn = ExamTurn(
            sequence=sequence, event_id=uuid4(), action=request.action, maneuver=maneuver,
            side=side, region=region_label, reply=reply, finding=finding.finding if finding else None,
        )
        return ExamRecord(turn, request, finding)
