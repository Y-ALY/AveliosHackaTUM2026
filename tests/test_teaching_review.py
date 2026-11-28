from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.main import create_app


@pytest.fixture(autouse=True)
def authored_baseline(monkeypatch):
    monkeypatch.setenv("PATIENT_DIALOGUE_PROVIDER", "authored")


def submitted(api, case_id="wrist-fall"):
    encounter = api.post("/api/v1/sessions", json={"case_id": case_id}).json()
    path = f'/api/v1/sessions/{encounter["session_id"]}'
    api.post(f"{path}/utterances", json={"text": "How did you hurt it?"})
    work = {"student": "Demo Student", "notes": "Fell.", "plan": "", "diagnosis": "Sprain"}
    assert api.post(f"{path}/submission", json=work).status_code == 201
    return encounter["session_id"]


def test_review_returns_the_case_key_and_round_trips_teacher_feedback(tmp_path):
    with TestClient(create_app(teaching_path=tmp_path / "teaching.sqlite3")) as api:
        session_id = submitted(api)
        review = api.get(f"/api/v1/teaching/submissions/{session_id}/review").json()
        assert review["expected_facts"] == ["mechanism", "timing", "location", "function"]
        assert "mechanism" in review["facts"] and review["diagnosis"]
        assert {"id": "palpate-right-wrist", "label": review["prepared_exams"][0]["label"],
                "finding": review["prepared_exams"][0]["finding"]} in review["prepared_exams"]
        assert review["feedback"] is None

        feedback = {
            "went_well": "Clear opening.", "to_improve": "Ask about function.", "notes": "",
            "turns": {"1": {"mark": "good", "note": "Nice open question."}},
            "board": {"background": "body", "strokes": [
                {"tool": "pen", "color": "#c0392b", "width": 0.01, "points": [[0.1, 0.2], [0.3, 0.4]]}]},
        }
        saved = api.put(f"/api/v1/teaching/submissions/{session_id}/feedback", json=feedback)
        assert saved.status_code == 200, saved.text
        stored = api.get(f"/api/v1/teaching/submissions/{session_id}/review").json()["feedback"]
        assert {key: stored[key] for key in feedback} == feedback
        assert api.get("/api/v1/teaching/feedback").json() == {session_id: saved.json()["updated_at"]}


def test_feedback_is_validated_and_needs_a_submission(tmp_path):
    with TestClient(create_app(teaching_path=tmp_path / "teaching.sqlite3")) as api:
        session_id = submitted(api)
        bad_stroke = {"board": {"strokes": [{"tool": "pen", "color": "red", "width": 0.01, "points": [[0, 0]]}]}}
        assert api.put(f"/api/v1/teaching/submissions/{session_id}/feedback", json=bad_stroke).status_code == 422
        assert api.put(f"/api/v1/teaching/submissions/{session_id}/feedback", json={"extra": 1}).status_code == 422
        missing = uuid4()
        assert api.put(f"/api/v1/teaching/submissions/{missing}/feedback", json={}).status_code == 404
        assert api.get(f"/api/v1/teaching/submissions/{missing}/review").status_code == 404
