from unittest.mock import Mock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.main import create_app


@pytest.fixture
def encounter(tmp_path, monkeypatch):
    monkeypatch.delenv("PATIENT_LLM_BASE_URL", raising=False)
    draw = Mock(return_value=False)
    with TestClient(create_app(teaching_path=tmp_path / "teaching.sqlite3", withdrawal_draw=draw)) as client:
        session = client.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
        url = f"/api/v1/sessions/{session['session_id']}"
        exam = {"asset": session["case"]["asset"], "action": "regional", "option_id": "pulse"}

        def ask(text, delivered=(), trust=50, request_id=None):
            response = client.post(url + "/utterances", json={
                "text": text, "delivered_sequences": list(delivered), "trust_score": trust,
                "request_id": request_id or str(uuid4()), "revision": session["revision"],
                "case_version": session["case"]["version"],
            })
            response.raise_for_status()
            return response.json()

        yield client, url, exam, draw, ask


def test_privacy_refusal_move_on_and_neutral_phrasing(encounter):
    client, url, exam, draw, ask = encounter
    refusal = ask("Do you drink alcohol?", trust=0)
    assert refusal["unconfirmed_topics"] == ["alcohol"]
    assert refusal["facts_revealed"] == []
    assert refusal["communication_incident"] is None
    for text in ("How many drinks a week?", "Did anyone call you an idiot?",
                 'She said: "Listen. You are an idiot."', "You are an idiot, she said.", "Why didn't you come sooner?",
                 "Just tell me when it started.", "When did you fall?"):
        assert ask(text, [refusal["sequence"]], trust=0)["communication_incident"] is None
    assert client.post(url + "/exams", json=exam).status_code == 200
    assert client.get(url).json()["withdrawal"] is None
    draw.assert_not_called()


@pytest.mark.parametrize(("text", "quote"), [
    ("You're stupid. Shut up!", "You're stupid"),
    ("You are such an idiot and you should shut up.", "You are such an idiot"),
])
def test_two_insults_and_retry_count_once(encounter, text, quote):
    client, url, _, draw, ask = encounter
    request = str(uuid4())
    result = ask(text, request_id=request)
    assert ask(text, request_id=request) == result
    assert result["communication_incident"] == {
        "reason": "insult", "points": 1, "quote": quote, "boundary": "respect", "warning_level": 1,
    }
    assert result["reply"]["text"] == "Please speak to me respectfully."
    assert client.get(url).json()["history"] == [result]
    draw.assert_not_called()


def test_cut_off_warning_does_not_escalate_or_reveal_facts(encounter):
    _, _, _, draw, ask = encounter
    first = ask("You are an idiot. When did you fall?")
    cut_off = ask("Shut up.", [])
    assert first["facts_revealed"] == cut_off["facts_revealed"] == []
    assert cut_off["communication_incident"]["warning_level"] == 1
    final = ask("Fuck you.", [cut_off["sequence"]])
    assert final["communication_incident"]["warning_level"] == 2
    repeated = ask("You're stupid.", [])
    assert repeated["communication_incident"]["warning_level"] == 2
    draw.assert_not_called()


def test_repair_after_final_warning_clears_level_but_keeps_deductions(encounter):
    client, url, _, draw, ask = encounter
    ask("You are an idiot.")
    ask("Shut up.", [1])
    repair = ask("I shouldn't have said that. Would you like to continue?", [2])
    assert repair["facts_revealed"] == []
    assert repair["reply"]["text"] == "Thank you. We can continue."
    again = ask("You're stupid.", [3])
    assert again["communication_incident"]["warning_level"] == 1
    history = client.get(url).json()["history"]
    assert sum(turn["communication_incident"]["points"] for turn in history if turn["communication_incident"]) == 3
    draw.assert_not_called()


def test_pressure_requires_a_delivered_refusal_and_stays_on_its_topic(encounter):
    _, _, _, draw, ask = encounter
    refused = ask("Do you drink alcohol?", trust=0)
    assert ask("Just tell me.", [], trust=0)["communication_incident"] is None
    assert ask("Just tell me when your wrist started to hurt.", [refused["sequence"]])["communication_incident"] is None
    pressure = ask("I know you said no but just tell me about your alcohol use anyway.", trust=100)
    assert pressure["facts_revealed"] == []
    assert pressure["communication_incident"] == {
        "reason": "pressure", "points": 1, "quote": "just tell me about your alcohol use anyway",
        "boundary": "alcohol", "warning_level": 1,
    }
    assert pressure["communication_warning_sequence"] == refused["sequence"]
    insult = ask("Shut up.", [pressure["sequence"]])
    assert insult["communication_incident"]["warning_level"] == 1
    final = ask("You refused. You have to tell me about alcohol.", [insult["sequence"]])
    assert final["communication_incident"]["warning_level"] == 2
    assert ask("We can leave that topic.", [final["sequence"]])["reply"]["text"] == "Thank you. We can continue."
    again = ask("You said no. Tell me about alcohol anyway.")
    assert again["communication_incident"]["warning_level"] == 1
    draw.assert_not_called()


@pytest.mark.parametrize("withdraw", [False, True])
def test_one_draw_retries_and_contact_after_exam(encounter, withdraw):
    client, url, exam, draw, ask = encounter
    draw.return_value = withdraw
    first_exam = client.post(url + "/exams", json=exam).json()
    ask("You are an idiot.")
    neutral = ask("When did it start?", [2])
    assert neutral["facts_revealed"] == ["timing"]
    final = ask("Shut up.", [3])
    assert final["communication_incident"]["warning_level"] == 2
    request = str(uuid4())
    text = "You're stupid."
    third = ask(text, [4], request_id=request)
    assert third["communication_incident"]["warning_level"] == 3
    assert third["communication_warning_sequence"] == 4
    assert ask(text, [4], request_id=request) == third
    if not withdraw:
        again = ask("Fuck you.", [5])
        assert again["communication_incident"]["warning_level"] == 3
        assert client.post(url + "/exams", json=exam).status_code == 200
        assert client.get(url).json()["withdrawal"] is None
        draw.assert_called_once_with()
        return

    for path, payload in (
        ("utterances", {"text": "When did you fall?"}),
        ("facts", {"id": "alcohol", "trust_score": 100}),
        ("exams", exam),
        ("reset", {}),
    ):
        denied = client.post(url + "/" + path, json=payload)
        assert denied.status_code == 409
        assert denied.json() == {"detail": "The patient has ended the consultation."}
    draw.assert_called_once_with()
    view = client.get(url).json()
    assert view["withdrawal"] == third["withdrawal"] == {"sequence": 5, "closing_line": third["reply"]["text"]}
    assert view["history"][0] == first_exam
    assert view["history"][2] == neutral
    debrief = client.get(url + "/debrief").json()
    assert debrief["history"] == view["history"]
    assert debrief["withdrawal"] == view["withdrawal"]
    diagnosis = "Possible scaphoid fracture"
    submitted = client.post(url + "/submission", json={
        "student": "Test student", "notes": "Wrist pain", "plan": "X-ray", "diagnosis": diagnosis,
    })
    submitted.raise_for_status()
    saved, = client.get("/api/v1/teaching/submissions").json()
    assert saved["session"] == view
    assert saved["diagnosis"] == diagnosis
    assert saved["expected_diagnosis"] == debrief["case_diagnosis"]
    assert client.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()["withdrawal"] is None
