import json
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.main import create_app


ROOT = Path(__file__).resolve().parents[1]
PATIENT_IDS = ("wrist-fall", "wrist-fall-maya")


@pytest.fixture(scope="module")
def paired_api(tmp_path_factory):
    with pytest.MonkeyPatch.context() as config:
        config.setenv("PATIENT_DIALOGUE_PROVIDER", "authored")
        config.delenv("PATIENT_LLM_BASE_URL", raising=False)
        app = create_app(teaching_path=tmp_path_factory.mktemp("paired-wrist") / "teacher.db")
    with TestClient(app) as api:
        yield api


def open_patient(api, patient_id, version):
    response = api.post("/api/v1/sessions", json={"case_id": patient_id, "case_version": version})
    assert response.status_code == 201
    state = response.json()
    return state, f"/api/v1/sessions/{state['session_id']}"


@pytest.mark.parametrize("version", [1, 2])
def test_paired_wrist_reuses_exam_evidence_and_rubric(paired_api, version):
    api = paired_api
    nora, maya = [open_patient(api, patient_id, version) for patient_id in PATIENT_IDS]
    assert nora[0]["case"]["asset"] == maya[0]["case"]["asset"]
    assert maya[0]["case"]["clinical_case_id"] == nora[0]["case"]["id"]
    assert nora[0]["opening"]["text"] != maya[0]["opening"]["text"]
    landmark = json.loads((ROOT / "backend" / "landmarks" / f"wrist-fall-v{version}.json").read_text())["regions"][0]
    reactions = []
    rubrics = []
    for state, path in (nora, maya):
        press = {
            "action": "palpation", "asset": state["case"]["asset"], "protocol": version,
            "node": landmark["node"], "point": landmark["center"], "revision": state["revision"],
        }
        def palpate(pressure, **details):
            response = api.post(path + "/exams", json={**press, **details, "pressure": pressure, "request_id": str(uuid4())})
            assert response.status_code == 200, response.text
            return response.json()

        light = palpate("light")
        firm = palpate("firm")
        rough = palpate("excessive", after=firm["event_id"])
        assert light["finding"] is None and light["reply"]["pain_score"] is None
        assert firm["reply"]["pain_score"] == rough["reply"]["pain_score"] == 7
        assert rough["rough"] and rough["finding"] is None
        recall = api.post(path + "/utterances", json={"text": "How much did that hurt?", "exam_event_id": firm["event_id"]}).json()
        assert recall["reply"]["pain_score"] == 7
        reactions.append(firm)
        debrief = api.get(path + "/debrief").json()
        rubrics.append({key: debrief[key] for key in ("expected_facts", "prepared_exams", "case_diagnosis")})
    assert reactions[0]["reply"]["text"] != reactions[1]["reply"]["text"]
    assert "ease up" in reactions[1]["reply"]["text"]
    for key in ("finding", "side", "region", "region_id", "pressure", "rough"):
        assert reactions[0][key] == reactions[1][key]
    assert rubrics[0] == rubrics[1]


def test_maya_has_her_own_identity_and_fresh_history(paired_api):
    api = paired_api
    state, path = open_patient(api, "wrist-fall-maya", 2)
    assert state["case"]["patient_name"] == "Maya Keller"
    identity = api.post(path + "/utterances", json={"text": "What is your name?"}).json()
    assert "Maya Keller" in identity["reply"]["text"]
    assert "Nora" not in identity["reply"]["text"]
    new_state, _ = open_patient(api, "wrist-fall-maya", 2)
    assert new_state["session_id"] != state["session_id"]
    assert new_state["history"] == []
    assert new_state["opening"] == state["opening"]
