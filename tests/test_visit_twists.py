"""Follow-up visits, a companion in the room, and what the patient held back because trust was low."""
from fastapi.testclient import TestClient

from backend.main import create_app

API = "/api/v1"


def start(api, **body):
    return api.post(f"{API}/sessions", json={"case_id": "wrist-fall", **body}).json()


def ask(api, session, text, trust_score=50):
    response = api.post(f"{API}/sessions/{session['session_id']}/utterances", json={"text": text, "trust_score": trust_score})
    assert response.status_code == 200, response.text
    return response.json()


def test_a_fact_held_back_for_low_trust_is_recorded_on_the_turn(tmp_path):
    with TestClient(create_app(teaching_path=tmp_path / "t.db")) as api:
        session = start(api)
        low = ask(api, session, "What worries you most?", trust_score=30)
        assert low["withheld_facts"] == ["concern"] and "concern" not in low["facts_revealed"]
        high = ask(api, session, "What worries you most?", trust_score=80)
        assert high["withheld_facts"] == [] and "concern" in high["facts_revealed"]


def test_a_companion_says_what_the_patient_holds_back_once(tmp_path):
    with TestClient(create_app(teaching_path=tmp_path / "t.db")) as api:
        session = start(api, companion=True)
        assert session["companion"] == {"name": "Mia", "relation": "Nora's sister",
                                        "intro": "Hi, I'm Mia, Nora's sister. I hope it's all right if I sit in."}
        turn = ask(api, session, "What worries you most?", trust_score=30)
        assert turn["companion_line"]["name"] == "Mia" and turn["companion_line"]["fact_id"] == "concern"
        assert "shift tomorrow" in turn["companion_line"]["text"]
        assert "concern" in turn["facts_revealed"] and "concern" not in turn["unconfirmed_topics"]
        again = ask(api, session, "And what worries you?", trust_score=30)
        assert again["companion_line"] is None  # Mia has already said it.
        alone = start(api)
        assert alone["companion"] is None
        assert ask(api, alone, "What worries you most?", trust_score=30)["companion_line"] is None


def test_a_wary_returning_patient_is_guarded_until_the_student_acknowledges_last_time(tmp_path):
    with TestClient(create_app(teaching_path=tmp_path / "t.db")) as api:
        session = start(api, mood="wary")
        assert session["mood"] == "wary" and session["opening"]["text"] == "Oh. Hello again."
        # Trust 60 clears the concern gate (55) on a calm day, but not while she is wary (+10).
        guarded = ask(api, session, "What worries you most?", trust_score=60)
        assert "concern" in guarded["withheld_facts"]
        softened = ask(api, session, "I'm sorry the last visit felt rushed.", trust_score=60)
        assert softened["reply"]["text"].startswith(("Thank you", "All right"))
        assert "concern" in ask(api, session, "What worries you most?", trust_score=60)["facts_revealed"]
        texts = " ".join(ask(api, start(api, mood="wary"), question, 60)["reply"]["text"]
                         for question in ["What happened?", "When was it?", "Where does it hurt?", "What makes it worse?"])
        assert "how much longer" not in texts.lower()  # Only a patient kept waiting nags about the wait.


def test_a_returning_patient_greets_the_student_warmly(tmp_path):
    with TestClient(create_app(teaching_path=tmp_path / "t.db")) as api:
        session = start(api, mood="returning")
        assert session["mood"] == "returning" and session["opening"]["text"] == "Hello again. Good to see you."
        assert "concern" in ask(api, session, "What worries you most?", trust_score=60)["facts_revealed"]
