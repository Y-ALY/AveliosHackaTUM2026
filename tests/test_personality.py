"""Personality-driven trust modifiers: trust only, never grading."""
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.dialogue_provider import ChatProvider
from backend.main import create_app
from backend.models import DialogueTurn, ExamTurn, PersonalityProfile, Reply
from backend.personality import evaluate_exam, evaluate_utterance

RAMBLE = " ".join(["So I was wondering, and please bear with me here, whether maybe the pain started"] * 6) + "?"


def dialogue(sequence, text, facts=(), **extra):
    return DialogueTurn(sequence=sequence, student_text=text, reply=Reply(text="Okay."), facts_revealed=list(facts), **extra)


def exam_turn(sequence):
    return ExamTurn(sequence=sequence, reply=Reply(text="Mm."), event_id=uuid4(), action="palpation", side="right", region="wrist")


def profile(archetype):
    return PersonalityProfile.model_validate({"archetype": archetype})


def test_a_profile_given_as_an_archetype_takes_its_starting_trust_and_sensitivities():
    assert profile("anxious").starting_trust == 45
    assert {item.trigger_id for item in profile("anxious").sensitivities} == {"unexplained_jargon", "unannounced_exam"}
    assert profile("stoic").starting_trust == 40
    assert profile("cooperative").sensitivities == []
    assert PersonalityProfile.model_validate({"archetype": "impatient", "starting_trust": 70}).starting_trust == 70


def test_impatient_patients_mind_rambling_and_repeated_answered_questions_but_not_follow_ups():
    impatient = profile("impatient")
    event = evaluate_utterance(impatient, [], RAMBLE)
    assert (event.kind, event.trust_delta, event.trigger_id) == ("penalty", -4, "rambling_or_repetition")
    assert "clock" in event.patient_reaction_cue
    answered = [dialogue(1, "When did the ankle pain start?", ["timing"])]
    assert evaluate_utterance(impatient, answered, "When did the ankle pain start?").trust_delta == -4
    # Asking again after the patient held something back is legitimate.
    held = [dialogue(1, "When did the ankle pain start?", ["timing"], withheld_facts=["concern"])]
    assert evaluate_utterance(impatient, held, "When did the ankle pain start?") is None
    assert evaluate_utterance(impatient, [], "When did it start?") is None


def test_recovery_wins_back_lost_trust_once_and_never_more_than_was_lost():
    impatient = profile("impatient")
    assert evaluate_utterance(impatient, [], "I know you're busy, so to recap: it started yesterday.") is None
    penalty = evaluate_utterance(impatient, [], RAMBLE)
    history = [dialogue(1, RAMBLE, personality_event=penalty)]
    recovery = evaluate_utterance(impatient, history, "I know you're busy, so to recap: it started yesterday.")
    assert (recovery.kind, recovery.trust_delta) == ("recovery", 4)
    history.append(dialogue(2, "To recap.", personality_event=recovery))
    assert evaluate_utterance(impatient, history, "I'll be quick, to recap once more.") is None


def test_anxious_patients_mind_unexplained_jargon_and_unannounced_exams():
    anxious = profile("anxious")
    jargon = evaluate_utterance(anxious, [], "It might be a scaphoid fracture.")
    assert (jargon.trigger_id, jargon.trust_delta) == ("unexplained_jargon", -5)
    assert evaluate_utterance(anxious, [], "It might be the scaphoid, a small bone at the base of your thumb.") is None
    assert evaluate_exam(anxious, [dialogue(1, "Any allergies?")]).trigger_id == "unannounced_exam"
    assert evaluate_exam(anxious, [dialogue(1, "I'm going to gently press on your wrist, is that okay?")]) is None
    # One event per run of exams, not one per press.
    assert evaluate_exam(anxious, [dialogue(1, "Any allergies?"), exam_turn(2)]) is None
    lost = [dialogue(1, "Scaphoid.", personality_event=jargon)]
    assert evaluate_utterance(anxious, lost, "In plain words, what worries you most?").trust_delta == 5


def test_stoic_patients_mind_early_sensitive_questions_and_minimized_pain():
    stoic = profile("stoic")
    assert evaluate_utterance(stoic, [], "Do you drink alcohol?").trigger_id == "rushed_sensitive_topic"
    assert evaluate_utterance(stoic, [], "Is it okay if I ask whether you drink alcohol?") is None
    later = [dialogue(i, "Tell me more.") for i in range(1, 6)]
    assert evaluate_utterance(stoic, later, "Do you drink alcohol?") is None
    assert evaluate_utterance(stoic, later, "Don't worry, it's just a sprain.").trust_delta == -5


def test_cooperative_patients_and_cases_without_a_profile_follow_the_standard_rules_only():
    for case_profile in (profile("cooperative"), None):
        assert evaluate_utterance(case_profile, [], RAMBLE) is None
        assert evaluate_exam(case_profile, []) is None


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(teaching_path=tmp_path / "teacher.db"))


def start(client, case_id):
    return client.post("/api/v1/sessions", json={"case_id": case_id}).json()


def say(client, state, text, trust=50):
    return client.post(f"/api/v1/sessions/{state['session_id']}/utterances", json={
        "text": text, "request_id": str(uuid4()), "revision": 1, "case_version": state["case"]["version"], "trust_score": trust,
    }).json()


def test_demo_patients_carry_their_personality_and_starting_trust(client):
    assert start(client, "ankle-twist")["personality"] == {"archetype": "impatient", "label": "Impatient", "starting_trust": 50}
    assert start(client, "shoulder-overhead")["personality"]["archetype"] == "stoic"
    assert start(client, "wrist-fall")["personality"]["archetype"] == "cooperative"


def test_a_personality_event_is_recorded_on_the_turn_and_lowers_this_turns_disclosure_trust(client):
    lena = start(client, "ankle-twist")
    turn = say(client, lena, RAMBLE + " When did it start?", trust=60)
    assert turn["personality_event"]["trust_delta"] == -4
    if turn["facts_revealed"]:
        assert turn["trust_at_disclosure"] == 56
    debrief = client.get(f"/api/v1/sessions/{lena['session_id']}/debrief").json()
    assert debrief["history"][0]["personality_event"]["trigger_id"] == "rambling_or_repetition"


def test_personality_never_changes_grade_deductions(client):
    """The same insult costs the same communication deduction whatever the patient's personality."""
    incidents = {}
    for case_id in ("ankle-twist", "wrist-fall", "shoulder-overhead"):
        state = start(client, case_id)
        incidents[case_id] = say(client, state, "You are such an idiot.")["communication_incident"]
    assert incidents["ankle-twist"] == incidents["wrist-fall"] == incidents["shoulder-overhead"]


def test_the_reaction_cue_reaches_the_generated_patient_prompt(monkeypatch, tmp_path):
    from tests.test_generated_dialogue import StubProvider
    provider = StubProvider()
    monkeypatch.setattr(ChatProvider, "from_env", lambda: provider)
    client = TestClient(create_app(teaching_path=tmp_path / "teacher.db"))
    lena = client.post("/api/v1/sessions", json={"case_id": "ankle-twist", "case_version": 2}).json()
    provider.drafts.append({"reply": "Can we speed this up?", "fact_ids": []})
    provider.verdicts.append({"verdict": "accept", "fact_ids": []})
    turn = say(client, lena, RAMBLE)
    assert turn["personality_event"]["kind"] == "penalty"
    drafts = [data for kind, data in provider.inputs if kind == "Draft"]
    assert drafts and any("clock" in note for note in drafts[-1]["persona"])


def test_teachers_set_the_archetype_through_the_personality_preset_and_can_tweak_starting_trust(tmp_path, monkeypatch):
    from backend.teaching import TeachingStore
    monkeypatch.setenv("PATIENT_DIALOGUE_PROVIDER", "authored")
    draft = {
        "patient_name": "Alex Demo", "age": 38, "title": "Sore wrist", "template_id": "ankle-twist", "diagnosis": "Wrist sprain",
        "opening": "Hello.", "complaint": "My wrist hurts.", "resting_pain": 3,
        "history": {"medications": "I haven't taken anything."},
        "expected_facts": ["chief_complaint"], "regional_findings": {}, "measurements": {},
    }
    db = tmp_path / "personality.sqlite3"
    store = TeachingStore(db)
    with TestClient(create_app(teaching_path=db)) as api:
        def publish(**extra):
            response = api.post("/api/v1/teaching/cases", json={**draft, **extra})
            assert response.status_code == 201, response.text
            return store.case(response.json()["id"], None).personality_profile
        worried = publish(personality_preset="worried")
        assert (worried.archetype, worried.starting_trust) == ("anxious", 45)
        assert publish(personality_preset="impatient", starting_trust=62).starting_trust == 62
        assert publish(personality="Speaks slowly.", style="direct").archetype == "cooperative"
        assert publish(personality_preset="calm", personality_archetype="stoic").archetype == "stoic"
        assert api.post("/api/v1/teaching/cases", json={**draft, "starting_trust": 101}).status_code == 422
