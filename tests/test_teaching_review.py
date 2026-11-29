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
            "turns": {"1": {"mark": "good", "note": "Nice open question.", "quote": "How did you hurt it?"}},
            "annotations": [
                {"id": str(uuid4()), "sequence": 1, "speaker": "student", "start": 0, "end": 3,
                 "kind": "highlight", "note": "", "follow_up": ""},
                {"id": str(uuid4()), "sequence": 1, "speaker": "student", "start": 4, "end": 7,
                 "kind": "comment", "note": "Can you describe what happened?", "follow_up": "Give the patient room to answer."},
            ],
            "board": {"background": "body", "strokes": [
                {"tool": "pen", "color": "#c0392b", "width": 0.01, "points": [[0.1, 0.2], [0.3, 0.4]]}]},
            "grade": {"scores": {"history": 4, "communication": 5, "examination": 3}},
        }
        saved = api.put(f"/api/v1/teaching/submissions/{session_id}/feedback", json=feedback)
        assert saved.status_code == 200, saved.text
        stored = api.get(f"/api/v1/teaching/submissions/{session_id}/review").json()["feedback"]
        assert {key: stored[key] for key in feedback} == feedback
        # Not every criterion is scored yet, so there is no overall grade.
        assert saved.json() == {"updated_at": saved.json()["updated_at"], "rating": None, "score": None, "max_score": None,
                                "penalty": 0, "sent_at": None, "rubric_scores": feedback["grade"]["scores"], "ai_draft": False}
        assert api.get("/api/v1/teaching/feedback").json() == {session_id: saved.json()}


def test_feedback_is_validated_and_needs_a_submission(tmp_path):
    with TestClient(create_app(teaching_path=tmp_path / "teaching.sqlite3")) as api:
        session_id = submitted(api)
        bad_stroke = {"board": {"strokes": [{"tool": "pen", "color": "red", "width": 0.01, "points": [[0, 0]]}]}}
        assert api.put(f"/api/v1/teaching/submissions/{session_id}/feedback", json=bad_stroke).status_code == 422
        assert api.put(f"/api/v1/teaching/submissions/{session_id}/feedback", json={"extra": 1}).status_code == 422
        # The overall grade is computed, so a hand-picked one is refused.
        for grade in ({"scores": {"history": 6}}, {"scores": {"bedside": 3}}, {"scores": {}, "rating": "fail"}):
            assert api.put(f"/api/v1/teaching/submissions/{session_id}/feedback", json={"grade": grade}).status_code == 422
        missing = uuid4()
        assert api.put(f"/api/v1/teaching/submissions/{missing}/feedback", json={}).status_code == 404
        assert api.get(f"/api/v1/teaching/submissions/{missing}/review").status_code == 404


def test_overall_grade_follows_the_rubric_points():
    from backend.teaching_review import overall_grade, summary
    full = lambda *values: dict(zip(["history", "communication", "examination", "reasoning"], values))
    assert overall_grade(full(5, 3, 4, 3)) == {"rating": "good", "points": 15, "raw": 15, "penalty": 0, "max": 20}
    assert [overall_grade(full(*values))["rating"] for values in
            [(5, 5, 4, 4), (5, 4, 4, 4), (4, 4, 3, 4), (3, 3, 3, 3), (3, 3, 2, 2), (3, 2, 2, 2), (1, 1, 1, 1)]] == \
        ["excellent", "good", "good", "pass", "borderline", "fail", "fail"]
    assert overall_grade(full(5, 5, 4, 4), penalty=3)["rating"] == "good"
    assert overall_grade(full(1, 1, 1, 1), penalty=30)["points"] == 0
    assert overall_grade({"history": 5}) is None
    draft = {"updated_at": "now", "grade": {"scores": full(4, 4, 4, 4)}, "ai_draft": True}
    pending = summary(draft, {})
    assert pending["rubric_scores"] == {} and pending["rating"] is None and pending["ai_draft"] is True
    assert summary({**draft, "ai_draft": False}, {})["rubric_scores"] == full(4, 4, 4, 4)


def test_students_see_a_review_only_after_the_teacher_sends_it(tmp_path):
    with TestClient(create_app(teaching_path=tmp_path / "teaching.sqlite3")) as api:
        session_id = submitted(api)
        review_path = f"/api/v1/teaching/reviews/{session_id}"
        send_path = f"/api/v1/teaching/submissions/{session_id}/send"
        assert api.get(review_path).status_code == 404
        assert api.post(send_path).status_code == 409  # Nothing written yet.

        grade = {"scores": {"history": 4, "communication": 4, "examination": 3, "reasoning": 4}}
        api.put(f"/api/v1/teaching/submissions/{session_id}/feedback", json={"went_well": "Clear.", "grade": grade})
        assert api.get(review_path).status_code == 404  # Saved, not sent.
        sent = api.post(send_path)
        assert sent.status_code == 200 and sent.json()["sent_at"] and sent.json()["rating"] == "good"

        copy = api.get(review_path).json()
        assert copy["submission"]["student"] == "Demo Student"
        assert copy["review"]["feedback"]["went_well"] == "Clear."
        # Later edits keep the review sent, and the student sees them.
        api.put(f"/api/v1/teaching/submissions/{session_id}/feedback", json={"went_well": "Clear and kind.", "grade": grade})
        assert api.get(review_path).json()["review"]["feedback"]["went_well"] == "Clear and kind."
        assert api.post(send_path).json()["sent_at"] == sent.json()["sent_at"]
        assert api.get(f"/api/v1/teaching/reviews/{uuid4()}").status_code == 404


def test_a_review_code_opens_the_review_on_any_device(tmp_path):
    with TestClient(create_app(teaching_path=tmp_path / "teaching.sqlite3")) as api:
        encounter = api.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
        path = f'/api/v1/sessions/{encounter["session_id"]}'
        api.post(f"{path}/utterances", json={"text": "How did you hurt it?"})
        work = {"student": "Demo Student", "notes": "", "plan": "", "diagnosis": "Sprain"}
        first = api.post(f"{path}/submission", json=work).json()
        code = first["review_code"]
        assert len(code) == 9 and code[4] == "-" and not set(code) & set("01OIL")
        assert api.post(f"{path}/submission", json=work).json() == {**first, "already_submitted": True}
        for typed in (code, code.lower(), code.replace("-", " ")):
            assert api.get(f"/api/v1/teaching/reviews/code/{typed}").json() == {"session_id": encounter["session_id"]}
        assert api.get("/api/v1/teaching/reviews/code/AAAA-AAAA").status_code == 404


def test_the_schema_is_versioned_and_older_databases_gain_review_codes(tmp_path):
    import json
    import sqlite3
    from backend.teaching import SCHEMA_VERSION, TeachingStore
    path = tmp_path / "old.sqlite3"
    with sqlite3.connect(path) as old:  # A version 1 database: no feedback table, no codes.
        old.execute("CREATE TABLE submissions (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
        old.execute("INSERT INTO submissions VALUES ('abc', ?)", (json.dumps({"student": "Old"}),))
    db = TeachingStore(path).connect()
    try:
        assert db.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        assert db.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert db.execute("SELECT session_id FROM review_codes").fetchall() == [("abc",)]
        assert db.execute("SELECT count(*) FROM feedback").fetchone()[0] == 0
    finally:
        db.close()


def test_recorded_communication_deductions_lower_the_grade_unless_the_teacher_dismisses_them(tmp_path):
    import json
    import sqlite3
    db_path = tmp_path / "teaching.sqlite3"
    with TestClient(create_app(teaching_path=db_path)) as api:
        session_id = submitted(api)
        # The case service records an incident on the offending turn (communication-penalties spec).
        with sqlite3.connect(db_path) as db:
            (data,), = db.execute("SELECT data FROM submissions WHERE id = ?", (session_id,))
            record = json.loads(data)
            turn = record["session"]["history"][0]
            turn["communication_incident"] = {"reason": "insult", "points": 1, "quote": "hurt", "boundary": "respect",
                                              "warning_level": 1}
            db.execute("UPDATE submissions SET data = ? WHERE id = ?", (json.dumps(record), session_id))
        path = f"/api/v1/teaching/submissions/{session_id}/feedback"
        grade = {"scores": {"history": 5, "communication": 4, "examination": 4, "reasoning": 5}}  # 18/20: Excellent
        penalised = api.put(path, json={"grade": grade}).json()
        assert (penalised["score"], penalised["rating"], penalised["penalty"]) == (17, "good", 1)
        assert api.get("/api/v1/teaching/feedback").json()[session_id]["rating"] == "good"
        dismissed = api.put(path, json={"grade": grade, "dismissed_penalties": [turn["sequence"]]}).json()
        assert (dismissed["score"], dismissed["rating"], dismissed["penalty"]) == (18, "excellent", 0)
