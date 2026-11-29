"""Press-and-hold palpation: how hard the student presses decides how much of a tender spot's reaction they get."""

import json
from pathlib import Path
from uuid import uuid4

import pytest

from backend.conversation import line_options

ROOT = Path(__file__).resolve().parents[1]
CASES = {
    # case: (authored reaction at the tender spot, its pain score)
    "wrist-fall": ("Ow, right there.", 7),
    "ankle-twist": ("Ah, that stings. Right where your finger is.", 6),
    "shoulder-overhead": ("A bit sore there. I can manage that.", 3),
}


def start(client, case_id, mood="calm"):
    result = client.post("/api/v1/sessions", json={"case_id": case_id, "mood": mood})
    assert result.status_code == 201
    return result.json()


def press(client, session, spot, **body):
    payload = {"request_id": str(uuid4()), "revision": session["revision"], "protocol": 2,
               "asset": session["case"]["asset"], "action": "palpation", **spot, **body}
    return client.post(f"/api/v1/sessions/{session['session_id']}/exams", json=payload)


def spots(session):
    """The tender spot from the landmark map and the same region on the other side, which is not tender."""
    case_id = session["case"]["id"]
    tender = json.loads((ROOT / "backend/landmarks" / f"{case_id}-v2.json").read_text())["regions"][0]
    manifest = json.loads((ROOT / "assets/manifest.json").read_text())
    asset = next(entry for entry in manifest["assets"] if (entry["id"], entry["version"]) == (session["case"]["asset"]["id"], 2))
    region = {"wrist-fall": "left-wrist", "ankle-twist": "right-ankle", "shoulder-overhead": "left-shoulder"}[case_id]
    other = next(anchor for anchor in asset["regions"] if anchor["id"] == region)
    return {"node": tender["node"], "point": tender["center"]}, {"node": other["node"], "point": other["point"]}


@pytest.mark.parametrize("case_id", CASES)
def test_a_firm_press_gets_the_authored_reaction(client, case_id):
    session = start(client, case_id)
    tender, _ = spots(session)
    turn = press(client, session, tender, pressure="firm").json()
    text, pain = CASES[case_id]
    assert turn["reply"]["text"] == text and turn["reply"]["pain_score"] == pain
    assert turn["pressure"] == "firm" and turn["finding"] and not turn["rough"]
    # The existing "Palpate here" button sends no pressure and means examination pressure.
    assert press(client, session, tender).json()["pressure"] == "firm"


@pytest.mark.parametrize("case_id", CASES)
def test_a_light_touch_on_a_tender_spot_makes_the_patient_wary_without_the_finding(client, case_id):
    session = start(client, case_id)
    tender, other = spots(session)
    light = press(client, session, tender, pressure="light").json()
    assert light["reply"] == {"text": line_options(case_id, "light_tender")[0], "expression": "concerned", "pain_score": None}
    assert light["finding"] is None and light["pressure"] == "light"
    # A second light touch uses the patient's next wording.
    assert press(client, session, tender, pressure="light").json()["reply"]["text"] == line_options(case_id, "light_tender")[1]
    # A spot that is not tender answers a light touch as it answers a firm one.
    calm = press(client, session, other, pressure="light").json()
    assert calm["reply"]["pain_score"] == 0 and calm["pressure"] == "light"


def test_pressing_on_after_the_pain_is_rough_and_recorded_once(client):
    session = start(client, "wrist-fall")
    tender, other = spots(session)
    firm = press(client, session, tender, pressure="firm").json()
    rough = press(client, session, tender, pressure="excessive", after=firm["event_id"]).json()
    assert rough["rough"] is True and rough["after"] == firm["event_id"] and rough["finding"] is None
    assert rough["reply"] == {"text": line_options("wrist-fall", "pressed_too_hard")[0], "expression": "wince", "pain_score": 7}
    # One press can only be too hard once, and a retry of the same request returns the same turn.
    assert press(client, session, tender, pressure="excessive", after=firm["event_id"]).status_code == 422
    history = client.get(f"/api/v1/sessions/{session['session_id']}").json()["history"]
    assert [turn["rough"] for turn in history] == [False, True]


def test_pressing_too_hard_needs_a_painful_firm_press_on_the_same_spot(client):
    session = start(client, "wrist-fall")
    tender, other = spots(session)
    calm = press(client, session, other, pressure="firm").json()
    assert press(client, session, other, pressure="excessive", after=calm["event_id"]).status_code == 422  # It didn't hurt.
    light = press(client, session, tender, pressure="light").json()
    assert press(client, session, tender, pressure="excessive", after=light["event_id"]).status_code == 422  # Never firm.
    firm = press(client, session, tender, pressure="firm").json()
    assert press(client, session, other, pressure="excessive", after=firm["event_id"]).status_code == 422  # Other spot.
    assert press(client, session, tender, pressure="excessive").status_code == 422  # No earlier press.
    assert press(client, session, tender, pressure="excessive", after=str(uuid4())).status_code == 422
    assert press(client, session, tender, pressure="firm", after=firm["event_id"]).status_code == 422
    assert press(client, session, tender, pressure="light", after=firm["event_id"]).status_code == 422


def test_an_irritated_patient_reacts_in_their_own_words_until_calmed(client):
    session = start(client, "ankle-twist", "irritated")
    tender, _ = spots(session)
    assert press(client, session, tender, pressure="light").json()["reply"]["text"] == "Careful!"
    client.post(f"/api/v1/sessions/{session['session_id']}/utterances",
                json={"text": "I'm so sorry about the long wait.", "trust_score": 50})
    assert press(client, session, tender, pressure="light").json()["reply"]["text"] == line_options("ankle-twist", "light_tender")[1]


def test_the_new_lines_carry_no_case_facts():
    for group, lines in json.loads((ROOT / "shared/patient-lines.json").read_text()).items():
        if group.startswith("_"):
            continue
        for key in ("light_tender", "pressed_too_hard"):
            for line in lines.get(key, []):
                assert not any(word in line.lower() for word in ("wrist", "ankle", "shoulder", "thumb", "bakery", "show"))
