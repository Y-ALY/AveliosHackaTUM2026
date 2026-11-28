from uuid import uuid4

from fastapi.testclient import TestClient

from backend.main import create_app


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
                                "sent_at": None}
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
    from backend.teaching_review import overall_grade
    full = lambda *values: dict(zip(["history", "communication", "examination", "reasoning"], values))
    assert overall_grade(full(5, 3, 4, 3)) == {"rating": "good", "points": 15, "raw": 15, "penalty": 0, "max": 20}
    assert [overall_grade(full(*values))["rating"] for values in
            [(5, 5, 4, 4), (5, 4, 4, 4), (4, 4, 3, 4), (3, 3, 3, 3), (3, 3, 2, 2), (3, 2, 2, 2), (1, 1, 1, 1)]] == \
        ["excellent", "good", "good", "pass", "borderline", "fail", "fail"]
    assert overall_grade(full(5, 5, 4, 4), penalty=3)["rating"] == "good"
    assert overall_grade(full(1, 1, 1, 1), penalty=30)["points"] == 0
    assert overall_grade({"history": 5}) is None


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
