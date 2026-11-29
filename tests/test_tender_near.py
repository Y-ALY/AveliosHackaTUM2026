"""Around a tender spot the patient is sore too, less than at the spot, and a press further away doesn't hurt."""

import json
import math
from pathlib import Path

import numpy as np
import pytest

from backend.casebook import Casebook
from backend.conversation import line_options
from backend.exam import ExamResolver
from tests.test_press_palpation import press, start

ROOT = Path(__file__).resolve().parents[1]
TENDER = {
    # case: (tender spot, its pain score, where the soreness is said to be)
    "wrist-fall": ("right-snuffbox-press", 7, "right wrist"),
    "ankle-twist": ("left-lateral-ankle-press", 6, "left ankle"),
    "shoulder-overhead": ("right-lateral-shoulder-press", 3, "right shoulder"),
}


@pytest.fixture(scope="module")
def surfaces():
    """Points on the patient's skin by distance from each tender spot, so presses land on the real mesh."""
    casebook = Casebook(ROOT / "backend/cases")
    resolver = ExamResolver(ROOT / "assets", ROOT / "backend/landmarks", casebook)
    result = {}
    for case_id, (finding_id, _, _) in TENDER.items():
        case = casebook.get(case_id)
        region = next(region for region, finding in resolver.landmarks[(case.id, case.version)] if finding.id == finding_id)
        points = np.unique(resolver.assets[(case.asset.id, case.asset.version)].surfaces[region.node].triangles.reshape(-1, 3), axis=0)
        distance = np.linalg.norm(points - np.asarray(region.center), axis=1)

        def between(low, high, points=points, distance=distance, node=region.node):
            inside = points[(distance > low) & (distance < high)]
            assert len(inside), (case_id, low, high)
            return {"node": node, "point": [float(value) for value in inside[len(inside) // 2]]}

        result[case_id] = region, between
    return result


@pytest.mark.parametrize("case_id", TENDER)
def test_near_a_tender_spot_is_milder_and_further_away_does_not_hurt(client, surfaces, case_id):
    region, between = surfaces[case_id]
    _, pain, where = TENDER[case_id]
    session = start(client, case_id)
    near = press(client, session, between(region.radius_m + .004, region.near_m - .004), pressure="firm").json()
    assert near["reply"] == {"text": line_options(case_id, "tender_near")[0], "expression": "wince",
                             "pain_score": math.ceil(pain / 2)}
    assert near["finding"] == f"Milder tenderness around the {where}" and not near["rough"]
    # The next press nearby uses the patient's next wording.
    again = press(client, session, between(region.radius_m + .004, region.near_m - .004), pressure="firm").json()
    assert again["reply"]["text"] == line_options(case_id, "tender_near")[1]
    far = press(client, session, between(region.near_m + .005, region.near_m + .03), pressure="firm").json()
    assert far["reply"] == {"text": "I can feel you pressing, but that doesn't hurt.", "expression": "neutral", "pain_score": 0}


def test_near_the_spot_follows_the_pressure_rules(client, surfaces):
    region, between = surfaces["wrist-fall"]
    session = start(client, "wrist-fall")
    spot = between(region.radius_m + .004, region.near_m - .004)
    light = press(client, session, spot, pressure="light").json()
    assert light["reply"]["text"] == line_options("wrist-fall", "light_tender")[0] and light["finding"] is None
    firm = press(client, session, spot, pressure="firm").json()
    rough = press(client, session, spot, pressure="excessive", after=firm["event_id"]).json()
    assert rough["rough"] is True and rough["reply"]["pain_score"] == firm["reply"]["pain_score"] == 4


def test_an_irritated_patient_says_it_in_their_own_words(client, surfaces):
    region, between = surfaces["wrist-fall"]
    session = start(client, "wrist-fall", "irritated")
    near = press(client, session, between(region.radius_m + .004, region.near_m - .004), pressure="firm").json()
    assert near["reply"]["text"] == line_options("wrist-fall", "tender_near", "irritated")[0] == "That's sore."


def test_only_tender_palpation_spots_have_a_sore_area_around_them():
    for file in (ROOT / "backend/landmarks").glob("*.json"):
        landmarks = json.loads(file.read_text())
        case = json.loads((ROOT / "backend/cases" / landmarks["case"]["id"] / f"v{landmarks['case']['version']}.json").read_text())
        findings = {finding["id"]: finding for finding in case["findings"]}
        for region in landmarks["regions"]:
            if "near_m" in region:
                finding = findings[region["finding_id"]]
                assert finding["action"] == "palpation" and finding["pain_score"] > 0
                assert region["radius_m"] < region["near_m"]


def test_the_sore_around_lines_carry_no_case_facts():
    for group, lines in json.loads((ROOT / "shared/patient-lines.json").read_text()).items():
        for line in [] if group.startswith("_") else lines.get("tender_near", []):
            assert not any(word in line.lower() for word in ("wrist", "ankle", "shoulder", "thumb", "snuffbox", "bone"))
