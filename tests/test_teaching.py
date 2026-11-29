from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from backend.main import create_app
from backend.symptoms import onset_reply
from backend.teaching import TeachingStore


@pytest.fixture(autouse=True)
def authored_baseline(monkeypatch):
    monkeypatch.setenv("PATIENT_DIALOGUE_PROVIDER", "authored")


def test_teacher_case_and_student_evidence_survive_service_restart(tmp_path):
    db = tmp_path / "teaching.sqlite3"
    with TestClient(create_app(teaching_path=db)) as api:
        published = api.post("/api/v1/teaching/cases", json={
            "patient_name": "Alex Demo", "age": 38, "title": "Sore wrist",
            "template_id": "ankle-twist", "diagnosis": "Wrist sprain",
            "opening": "Hi there.", "complaint": "My left wrist hurts.",
            "style": "reserved", "resting_pain": 3,
            "nationality": "Filipino", "personality": "Reserved and worried about missing work.",
            "gender": "nonbinary", "clinical_context": "I have a uterus.",
            "reassurance_reply": "Thanks. It's a relief to hear that.",
            "history": {"timing": "It started this morning."}, "expected_facts": ["timing"],
            "regional_findings": {"palpate-left-wrist": "Tender on the left."},
            "measurements": {"pulse": "72 bpm"},
        })
        assert published.status_code == 201, published.text
        case = published.json()
        assert case["asset"]["id"] == "lena-exam"
        assert "Wrist sprain" not in published.text

    with TestClient(create_app(teaching_path=db)) as api:
        assert case in api.get("/api/v1/cases").json()
        encounter = api.post("/api/v1/sessions", json={"case_id": case["id"]}).json()
        path = f'/api/v1/sessions/{encounter["session_id"]}'
        assert encounter["opening"]["text"] == "Hi there."
        spoke = api.post(f"{path}/utterances", json={"text": "When did it start?"}).json()
        assert spoke["facts_revealed"] == ["timing"]
        assert spoke["reply"]["text"] == "Well… It started this morning."
        exam = api.post(f"{path}/exams", json={
            "asset": case["asset"], "action": "regional", "option_id": "palpate-left-wrist",
        }).json()
        assert exam["finding"] == "Tender on the left."
        nationality = api.post(f"{path}/utterances", json={"text": "What is your nationality?"}).json()
        assert nationality["facts_revealed"] == ["nationality"]
        assert "Filipino" in nationality["reply"]["text"]
        gender = api.post(f"{path}/utterances", json={"text": "What is your gender identity?"}).json()
        assert gender["reply"]["text"] == "Well… I identify as nonbinary."
        context = api.post(f"{path}/utterances", json={"text": "Can you tell me about your reproductive history?"}).json()
        assert context["facts_revealed"] == ["clinical_context"]
        reassured = api.post(f"{path}/utterances", json={"text": "That sounds painful."}).json()
        assert reassured["reply"]["text"] == "Thank you. That's good to hear."
        assert api.get(f"{path}/debrief").json()["case_diagnosis"] == "Wrist sprain"
        work = {"student": "Demo Student", "notes": "Pain began today.", "plan": "Discuss follow-up.", "diagnosis": "Sprain"}
        assert api.post(f"{path}/submission", json=work).json()["already_submitted"] is False
        assert api.post(f"{path}/submission", json={**work, "student": "Another Student"}).json()["already_submitted"] is True

    with TestClient(create_app(teaching_path=db)) as api:
        record, = api.get("/api/v1/teaching/submissions").json()
        assert record["student"] == "Demo Student"
        assert record["notes"] == work["notes"]
        assert record["session"]["history"] == [spoke, exam, nationality, gender, context, reassured]


@pytest.fixture
def case_draft():
    return {
        "patient_name": "Alex Demo", "age": 38, "title": "Sore wrist",
        "template_id": "ankle-twist", "diagnosis": "Wrist sprain",
        "opening": "Hello.", "complaint": "My wrist hurts.", "resting_pain": 3,
        "history": {"medications": "I haven't taken anything."},
        "expected_facts": ["chief_complaint"], "regional_findings": {}, "measurements": {},
    }


def test_teacher_publishes_preset_and_custom_personalities(tmp_path, case_draft):
    db = tmp_path / "personalities.sqlite3"
    store = TeachingStore(db)
    draft = case_draft
    with TestClient(create_app(teaching_path=db)) as api:
        options = api.get("/api/v1/teaching/builder").json()
        preset = next(option for option in options["personalities"] if option["id"] == "worried")
        published = api.post("/api/v1/teaching/cases", json={**draft, "personality_preset": preset["id"]})
        assert published.status_code == 201, published.text
        case = store.case(published.json()["id"], None)
        assert case.personality == preset["personality"]
        assert case.dialogue_style == preset["style"] == "anxious"
        assert case.reassurance_reply == preset["reassurance_reply"]

        custom = "Speaks deliberately and asks several follow-up questions."
        published = api.post("/api/v1/teaching/cases", json={**draft, "personality": custom, "style": "talkative"})
        assert published.status_code == 201, published.text
        case = store.case(published.json()["id"], None)
        assert case.personality == custom
        assert case.dialogue_style == "talkative"
        assert case.reassurance_reply == "I'm glad you explained that. I feel better about it now."

        invalid = api.post("/api/v1/teaching/cases", json={**draft, "personality_preset": "unknown"})
        assert invalid.status_code == 422
        assert invalid.json() == {"detail": "Choose a listed personality."}


@pytest.mark.parametrize("history", [None, {}, {"medications": " \t\n "}])
def test_teacher_must_write_an_interview_response(tmp_path, case_draft, history):
    case_draft.pop("history")
    if history is not None:
        case_draft["history"] = history
    case_draft["symptom_onset"] = "2025-01-15"
    with TestClient(create_app(teaching_path=tmp_path / "teaching.sqlite3")) as api:
        response = api.post("/api/v1/teaching/cases", json=case_draft)
        assert response.status_code == 422
        assert response.json() == {"detail": "Add at least one interview response."}


def test_teacher_anatomy_example_must_match_body(tmp_path, case_draft):
    case_draft.update(gender="Man", diagnosis="Uterine fibroids", anatomy_example="Uterus")
    with TestClient(create_app(teaching_path=tmp_path / "teaching.sqlite3")) as api:
        response = api.post("/api/v1/teaching/cases", json=case_draft)
        assert response.status_code == 422
        assert response.json() == {"detail": "Choose an anatomy example that matches the patient's body and diagnosis."}

        automatic_example = api.post("/api/v1/teaching/cases", json={**case_draft, "gender": "Nonbinary"})
        assert automatic_example.status_code == 201, automatic_example.text

        case_draft.pop("anatomy_example")
        manually_written = api.post("/api/v1/teaching/cases", json=case_draft)
        assert manually_written.status_code == 201, manually_written.text


def test_sourced_areas_stay_fixed_within_an_encounter(tmp_path, monkeypatch):
    choices = iter([0, 1])
    monkeypatch.setattr("backend.sessions.choice", lambda values: values[next(choices)])
    with TestClient(create_app(teaching_path=tmp_path / "patterns.sqlite3")) as api:
        draft = {
            "patient_name": "Alex Demo", "age": 38, "title": "Shoulder pain",
            "template_id": "shoulder-overhead", "diagnosis": "Rotator cuff tendinitis",
            "opening": "Hello.", "complaint": "My shoulder hurts.", "style": "direct",
            "resting_pain": 3, "history": {"medications": "I haven't taken anything."},
            "expected_facts": ["timing", "location"],
            "regional_findings": {}, "measurements": {},
            "symptom_onset": (date.today() - timedelta(weeks=3)).isoformat(),
            "onset_precision": "unsure", "symptom_pattern": "rotator-cuff-tendinitis",
            "symptom_area_ids": ["front-shoulder", "side-shoulder"], "symptom_area_mode": "one",
        }
        invalid = api.post("/api/v1/teaching/cases", json={**draft, "symptom_area_ids": ["outside-ankle"]})
        assert invalid.status_code == 422

        def start_case(mode):
            published = api.post("/api/v1/teaching/cases", json={**draft, "symptom_area_mode": mode})
            assert published.status_code == 201, published.text
            return published.json()["id"]

        def interview(case_id):
            session = api.post("/api/v1/sessions", json={"case_id": case_id}).json()
            path = f'/api/v1/sessions/{session["session_id"]}'
            for _ in range(2):
                reply = api.post(f"{path}/utterances", json={"text": "Where does it hurt?"}).json()
                assert reply["facts_revealed"] == ["location"]
            report = api.get(f"{path}/debrief").json()
            location = report["facts"]["location"]
            first, again = (turn["reply"]["text"] for turn in report["history"])
            # Asked again, the patient repeats the same answer after "Like I said, ".
            assert first == location and again != location and again.endswith(location[1:])
            assert report["facts"]["timing"] == "I'm not sure exactly, but I think it started about 3 weeks ago."
            return location

        variant_case = start_case("one")
        assert interview(variant_case) == "I feel it around the front of my shoulder."
        assert interview(variant_case) == "I feel it around the side of my shoulder."
        assert interview(start_case("all")) == "I feel it around the front of my shoulder and the side of my shoulder."


def test_approximate_onset_uses_the_consultation_date():
    start = date(2025, 1, 1)
    assert onset_reply(start, "approximate", date(2025, 1, 15)) == "I'd say it started about 2 weeks ago."
