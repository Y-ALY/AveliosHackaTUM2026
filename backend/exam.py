import hashlib
import json
import math
from dataclasses import dataclass, replace
from pathlib import Path
from uuid import UUID, uuid4

import numpy as np
import trimesh
from pydantic import BaseModel, Field

from collections.abc import Mapping

from .casebook import Case, Casebook, Finding
from .conversation import line_options
from .persona import CLINICAL_WORDING
from .models import (
    AssetRef, Contact, ExamRequest, ExamTurn, Identifier, Maneuver, Movement, Palpation, Point, Regional, Reply, Side,
)

LEGACY_SURFACE_TOLERANCE_M = .002
ANATOMICAL_SURFACE_TOLERANCE_M = .003
BODY_SURFACES = {"Skin", "Top", "Bottom", "Dress"}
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
    # A tender spot is sore around it too, less than at the spot itself: a palpation within this distance of the
    # center gets a milder reaction. Pain localises to the spot, so the student can still find the worst of it.
    near_m: float | None = Field(default=None, gt=0, le=.15)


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
    # Near a tender spot rather than on it: a milder reaction and no finding.
    near: bool = False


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

    def contains(self, point: np.ndarray, tolerance: float) -> bool:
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


def stable_region_id(side: Side, region: str) -> str:
    return "-".join([*([side] if side != "midline" else []), *region.split()])


def distance_to_bone(point: np.ndarray, start: np.ndarray, end: np.ndarray) -> float:
    direction = end - start
    chord = np.clip(np.dot(point - start, direction) / np.dot(direction, direction), 0, 1)
    return float(np.linalg.norm(point - start - direction * chord))


@dataclass
class SpatialAsset:
    protocol: int
    surfaces: dict[str, Surface]
    joints: dict[str, dict[str, np.ndarray]]

    def region(self, node: str, point: np.ndarray) -> tuple[Side, str]:
        if self.protocol == 1:
            return label(node, point)
        side: Side = "left" if point[0] > 0 else "right"
        joints = self.joints[side]
        shoulder, elbow, wrist, knee, ankle = (joints[name] for name in ("shoulder", "elbow", "wrist", "knee", "ankle"))
        x, height, _ = point
        width = abs(shoulder[0])
        if height > shoulder[1] + .12 and abs(x) < width * .9:
            return "midline", "head" if height > shoulder[1] + .16 else "neck"
        if node in ("Skin", "Top", "Dress") and abs(x) > width * .82:
            if distance_to_bone(point, shoulder, elbow) < .116 and height >= shoulder[1] - .102:
                return side, "shoulder"
            if node != "Dress" and abs(x) > width * 1.06:
                if node == "Skin" and np.linalg.norm(point - wrist) <= .078:
                    return side, "wrist"
                if node == "Skin" and height < wrist[1] - .035 and abs(x) > width * 1.36:
                    return side, "hand"
                if distance_to_bone(point, shoulder, elbow) < .087:
                    return side, "upper arm"
                if node == "Skin" and distance_to_bone(point, elbow, wrist) < .08:
                    return side, "forearm"
        if height < knee[1] + .20 or node == "Bottom":
            if height >= knee[1] - .055:
                return side, "upper leg"
            if ankle[1] - .033 <= height <= ankle[1] + .074 and abs(point[2] - ankle[2]) < .086:
                return side, "ankle"
            return side, "foot" if height < ankle[1] else "lower leg"
        return "midline", "torso"

    def contact(self, node: str, point: np.ndarray) -> tuple[Side, str]:
        surface = self.surfaces.get(node)
        tolerance = ANATOMICAL_SURFACE_TOLERANCE_M if self.protocol == 2 else LEGACY_SURFACE_TOLERANCE_M
        if surface is None or not surface.contains(point, tolerance):
            raise ExamInputError("Hit is not on a known patient surface")
        return self.region(node, point)


class ExamResolver:
    def __init__(self, assets: Path, landmarks: Path, casebook: Casebook):
        manifest = json.loads((assets / "manifest.json").read_text(encoding="utf-8"))
        self.procedures = casebook.procedures
        self.assets: dict[tuple[str, int], SpatialAsset] = {}
        self.landmarks: dict[tuple[str, int], list[tuple[Landmark, Finding]]] = {}
        for asset in manifest["assets"]:
            key = (asset["id"], asset["version"])
            file = assets / asset["url"].rsplit("/", 1)[-1]
            if hashlib.sha256(file.read_bytes()).hexdigest() != asset["sha256"]:
                raise ValueError(f"Asset checksum mismatch for {key}")
            scene = trimesh.load_scene(file, process=False)
            protocol = asset.get("protocol", 1)
            surfaces = {node: Surface.from_node(scene, node) for node in scene.graph.nodes_geometry
                        if protocol == 1 or node in BODY_SURFACES}
            joints = {side: {name: np.asarray(point) for name, point in values.items()}
                      for side, values in asset.get("joints", {}).items()}
            spatial = SpatialAsset(protocol, surfaces, joints)
            for anchor in asset.get("regions", []):
                side, region = spatial.contact(anchor["node"], np.asarray(anchor["point"]))
                if stable_region_id(side, region) != anchor["id"]:
                    raise ValueError(f"Region anchor mismatch for {key}: {anchor['id']} is {side} {region}")
            self.assets[key] = spatial
        for file in sorted(landmarks.glob("*.json")):
            mapping = LandmarkMap.model_validate_json(file.read_text(encoding="utf-8"))
            key = (mapping.case.id, mapping.case.version)
            case = casebook.cases[key]
            if mapping.asset != case.asset or key in self.landmarks:
                raise ValueError(f"Invalid or duplicate landmark map for {key}")
            spatial = self.assets[(case.asset.id, case.asset.version)]
            findings = {finding.id: finding for finding in case.findings}
            pairs = []
            for region in mapping.regions:
                finding = findings[region.finding_id]
                point = np.asarray(region.center)
                site = spatial.contact(region.node, point)
                side, region_label = site
                if side != finding.side or (finding.maneuver and MANEUVERS.get(region_label) != finding.maneuver):
                    raise ValueError(f"Landmark surface or side mismatch for {region.finding_id}")
                option = self.procedures.get(finding.option_id)
                if (option is None or (option.side, option.site) != site
                        or (option.action, option.maneuver) != (finding.action, finding.maneuver)):
                    raise ValueError(f"Menu procedure must match the calibrated test for {region.finding_id}")
                if region.near_m is not None and (finding.action != "palpation" or not finding.pain_score
                                                  or region.near_m <= region.radius_m):
                    raise ValueError(f"Only a tender palpation spot can be sore around it: {region.finding_id}")
                pairs.append((region, finding))
            if {finding.id for _, finding in pairs} != findings.keys():
                raise ValueError(f"Incomplete landmark map for {key}")
            self.landmarks[key] = pairs
        for key, case in casebook.cases.items():
            if (case.asset.id, case.asset.version) not in self.assets:
                raise ValueError(f"Unknown examination asset for {key}")
            if case.findings and (case.clinical_id, case.version) not in self.landmarks:
                raise ValueError(f"Clinical landmarks require a map for {key}")

    def contact(self, case: Case, request: Contact) -> tuple[Side, str]:
        if request.asset != case.asset:
            raise ExamInputError("Asset ID or version does not match this session")
        spatial = self.assets[(case.asset.id, case.asset.version)]
        if request.protocol != spatial.protocol:
            raise ExamInputError("Contact protocol does not match the patient asset")
        if spatial.protocol == 2 and (request.revision is None or request.request_id is None):
            raise ExamInputError("Versioned contacts require the encounter revision and request ID")
        return spatial.contact(request.node, np.asarray(request.point))

    def resolve(self, case: Case, request: ExamRequest, sequence: int,
                previous: Mapping[UUID, "ExamRecord"] | None = None, mood: str = "calm") -> ExamRecord:
        """An exam outcome. A palpation's pressure decides how much of a tender spot's authored reaction it gets."""
        record = self.resolve_contact(case, request, sequence)
        previous = previous or {}
        if record.near:
            # The patient's own words for the soreness around the spot, in this mood, varied as it comes up again.
            said = sum(item.near and item.turn.pressure == "firm" for item in previous.values())
            record = replace(record, turn=record.turn.model_copy(update={"reply": record.turn.reply.model_copy(
                update={"text": pick(case, "tender_near", mood, said)})}))
        if not isinstance(request, Palpation) or request.pressure == "firm":
            if isinstance(request, Palpation) and request.after is not None:
                raise ExamInputError("Only pressing too hard refers to an earlier press")
            return record if not isinstance(request, Palpation) else self.with_pressure(record, "firm")
        tender = bool(record.turn.reply.pain_score)
        if request.pressure == "light":
            if request.after is not None:
                raise ExamInputError("Only pressing too hard refers to an earlier press")
            if not tender:
                return self.with_pressure(record, "light")
            # A light touch on a tender spot makes the patient wary. The authored reaction and its pain score
            # belong to examination pressure, so this press records no finding.
            said = sum(item.turn.pressure == "light" and item.turn.reply.expression == "concerned" for item in previous.values())
            reply = Reply(text=pick(case, "light_tender", mood, said), expression="concerned")
            return self.with_pressure(record, "light", reply=reply, finding=None)
        # Pressing on after the patient's pain reaction to a firm press on the same spot.
        earlier = previous.get(request.after) if request.after else None
        if (earlier is None or earlier.turn.action != "palpation" or earlier.turn.pressure != "firm"
                or not earlier.turn.reply.pain_score or earlier.turn.region_id != record.turn.region_id
                or earlier.turn.side != record.turn.side):
            raise ExamInputError("Pressing too hard follows a painful firm press on the same spot")
        if any(item.turn.after == request.after for item in previous.values()):
            raise ExamInputError("That press was already recorded as too hard")
        rough = sum(item.turn.rough for item in previous.values())
        reply = Reply(text=pick(case, "pressed_too_hard", mood, rough), expression="wince",
                      pain_score=earlier.turn.reply.pain_score)
        return self.with_pressure(record, "excessive", reply=reply, finding=None, after=request.after, rough=True)

    @staticmethod
    def with_pressure(record: "ExamRecord", pressure: str, *, reply: Reply | None = None, finding: Finding | None | bool = True,
                      after: UUID | None = None, rough: bool = False) -> "ExamRecord":
        keep = finding is True
        update = {"pressure": pressure, "after": after, "rough": rough}
        if reply is not None:
            update["reply"] = reply
        if not keep:
            update["finding"] = None
        return ExamRecord(record.turn.model_copy(update=update), record.request, record.finding if keep else None, record.near)

    def resolve_contact(self, case: Case, request: ExamRequest, sequence: int) -> ExamRecord:
        if isinstance(request, Regional):
            if request.asset != case.asset:
                raise ExamInputError("Asset ID or version does not match this session")
            procedure = self.procedures.get(request.option_id)
            if procedure is None:
                raise ExamInputError("Unknown exam option")
            finding = next((item for item in case.findings if item.option_id == procedure.id), None)
            observation = case.measurements[procedure.vital] if procedure.vital else procedure.finding
            if case.dialogue_style and not procedure.vital:
                observation = case.regional_findings.get(procedure.id)
            reply = finding_reply(case, finding) if finding else procedure.reply
            if case.dialogue_style and not procedure.vital:
                reply = Reply(text="Okay, I'll do that." if observation else "No response was recorded for this exam.")
            region = procedure.site or procedure.region
            turn = ExamTurn(
                sequence=sequence, event_id=uuid4(), action=procedure.action, option_id=procedure.id, maneuver=procedure.maneuver,
                side=procedure.side, region=region,
                region_id=stable_region_id(procedure.side, region) if procedure.side != "bilateral" else None,
                reply=reply,
                finding=finding.finding if finding else observation, vital=procedure.vital, sound=procedure.sound,
            )
            return ExamRecord(turn, request, finding)
        side, region_label = self.contact(case, request)
        point = np.asarray(request.point)
        maneuver = request.maneuver if isinstance(request, Movement) else None
        if maneuver and MANEUVERS.get(region_label) != maneuver:
            raise ExamInputError("Select the body region that matches the movement")
        if case.dialogue_style:
            option = next((item for item in self.procedures.values()
                           if (item.action, item.side, item.site, item.maneuver)
                           == (request.action, side, region_label, maneuver)), None)
            if option:
                return self.resolve_contact(case, Regional(asset=request.asset, action="regional", option_id=option.id), sequence)
        matches = []
        for region, finding in self.landmarks.get((case.clinical_id, case.version), []):
            if (finding.action, finding.maneuver) != (request.action, maneuver) or side != finding.side:
                continue
            if request.protocol == 1 and region.node != request.node:
                continue
            if request.protocol == 2 and maneuver and MANEUVERS.get(region_label) == maneuver:
                matches.append((0, finding))
                continue
            if region.node != request.node:
                continue
            distance = float(np.linalg.norm(point - region.center))
            if distance <= region.radius_m:
                matches.append((distance, finding))
        closest = min(matches, key=lambda candidate: (candidate[0], candidate[1].id), default=None)
        finding = closest[1] if closest else None
        near = None if finding or request.action != "palpation" else self.near(case, request, side, point)
        if near:
            # Around a tender spot: sore, but less than at the spot itself, and not the spot's finding.
            procedure = self.procedures[near.option_id]
            turn = ExamTurn(
                sequence=sequence, event_id=uuid4(), action=request.action, maneuver=None,
                side=side, region=region_label, region_id=stable_region_id(side, region_label),
                reply=Reply(text=pick(case, "tender_near", "calm", 0), expression="wince",
                            pain_score=math.ceil(near.pain_score / 2)),
                finding=f"Milder tenderness around the {near.side} {procedure.site}",
            )
            return ExamRecord(turn, request, None, near=True)
        if finding:
            reply = finding_reply(case, finding)
        elif case.dialogue_style:
            reply = Reply(text="I don't have a response recorded for this exam.")
        elif maneuver:
            reply = Reply(text="I can move it like that. It doesn't hurt.", pain_score=0)
        else:
            reply = Reply(text="I can feel you pressing, but that doesn't hurt.", pain_score=0)
        turn = ExamTurn(
            sequence=sequence, event_id=uuid4(), action=request.action, maneuver=maneuver,
            side=side, region=region_label, region_id=stable_region_id(side, region_label), reply=reply,
            finding=finding.finding if finding else None,
        )
        return ExamRecord(turn, request, finding)


    def near(self, case: Case, request: Contact, side: Side, point: np.ndarray) -> Finding | None:
        """The tender spot a palpation is near, when it misses the spot itself."""
        nearby = [(float(np.linalg.norm(point - region.center)), finding)
                  for region, finding in self.landmarks.get((case.clinical_id, case.version), [])
                  if region.near_m is not None and finding.side == side and region.node == request.node
                  and float(np.linalg.norm(point - region.center)) <= region.near_m]
        return min(nearby, key=lambda candidate: (candidate[0], candidate[1].id), default=(0, None))[1]


def finding_reply(case: Case, finding: Finding) -> Reply:
    reply = finding.patient_reply()
    text = CLINICAL_WORDING.get(case.id, {}).get("exams", {}).get(finding.id)
    return reply.model_copy(update={"text": text}) if text else reply


def pick(case: Case, key: str, mood: str, index: int) -> str:
    """The patient's own wording for a line, varied by how often it has come up."""
    options = line_options(case.id, key, mood)
    return options[index % len(options)]
