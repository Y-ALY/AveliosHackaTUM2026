import pytest

from backend.dialogue import FACT_THRESHOLDS
from backend.dialogue import first_sentence


QUESTIONS = {
    "concern": "What concerns you?",
    "household": "Who do you live with?",
    "substances": "Can you tell me about your substance use?",
    "smoking": "Do you smoke?",
    "alcohol": "Do you drink alcohol?",
    "recreational_drugs": "Do you use any recreational drugs?",
    "social": "Where do you work?",
}


@pytest.mark.parametrize(("case_id", "topic", "cutoff"), [
    (case, topic, cutoff) for case, gates in FACT_THRESHOLDS.items() for topic, cutoff in gates.items()
])
def test_fact_lookup_and_utterance_enforce_each_gate(client, case_id, topic, cutoff):
    session = client.post("/api/v1/sessions", json={"case_id": case_id}).json()
    url = f"/api/v1/sessions/{session['session_id']}"
    authored = client.get(url + "/debrief").json()["facts"][topic]
    for score in (cutoff - 1, cutoff):
        lookup = client.post(url + "/facts", json={"id": topic, "trust_score": score})
        lookup.raise_for_status()
        turn = client.post(url + "/utterances", json={"text": QUESTIONS[topic], "trust_score": score}).json()
        assert lookup.json()["text"] == turn["reply"]["text"]
        if score < cutoff:
            assert lookup.json() == {"text": "I'd rather leave that for later.", "withheld_id": topic}
            assert turn["facts_revealed"] == [] and turn["trust_at_disclosure"] is None
            assert turn["unconfirmed_topics"] == [topic]
        else:
            assert lookup.json() == {"text": authored, "id": topic}
            assert turn["facts_revealed"] == [topic] and turn["trust_at_disclosure"] == score
            assert turn["unconfirmed_topics"] == []
    assert len(client.get(url).json()["history"]) == 2


def test_fact_lookup_is_scoped_and_does_not_add_dialogue_turns(client):
    wrist, ankle = [
        client.post("/api/v1/sessions", json={"case_id": name}).json()["session_id"]
        for name in ("wrist-fall", "ankle-twist")
    ]
    wrist_url = f"/api/v1/sessions/{wrist}"
    ankle_url = f"/api/v1/sessions/{ankle}"
    assert client.post(wrist_url + "/facts", json={"id": "household", "trust_score": 100}).json()["id"] == "household"
    for topic in ("recreational_drugs", "blood_type", "chest_pain", "instructor_diagnosis"):
        lookup = client.post(ankle_url + "/facts", json={"id": topic, "trust_score": 100})
        expected = "I'd rather keep that private." if topic == "recreational_drugs" else "I'm not sure about that."
        assert lookup.json() == {"text": expected}
    for payload in ({"id": "concern"}, {"id": "concern", "trust_score": None}, {"id": "concern", "trust_score": 101}):
        assert client.post(ankle_url + "/facts", json=payload).status_code == 422
    for url in (wrist_url, ankle_url):
        assert client.get(url + "/debrief").json()["history"] == []


@pytest.mark.parametrize("case_id", ["wrist-fall", "ankle-twist", "shoulder-overhead"])
def test_fact_thresholds_and_history(client, case_id):
    session_id = client.post("/api/v1/sessions", json={"case_id": case_id}).json()["session_id"]
    url = f"/api/v1/sessions/{session_id}"
    question = {"text": "When did it start? What concerns you?"}

    guarded = client.post(url + "/utterances", json={**question, "trust_score": 54}).json()
    assert guarded["facts_revealed"] == ["timing"]
    assert "rather leave" in guarded["reply"]["text"]

    open_reply = client.post(url + "/utterances", json={**question, "trust_score": 55}).json()
    assert open_reply["trust_at_disclosure"] == 55
    assert open_reply["facts_revealed"] == ["timing", "concern"]
    assert "rather leave" not in open_reply["reply"]["text"]
    assert client.get(url).json()["history"] == [guarded, open_reply]

    summary = client.get(url + "/debrief").json()
    assert summary["history"] == [guarded, open_reply]
    assert summary["facts"]["concern"] in open_reply["reply"]["text"]
    assert summary["case_diagnosis"]
    assert "timing" in summary["expected_facts"]
    assert "case_diagnosis" not in client.get(url).json()
    assert "facts" not in client.get(url).json()

    legacy = client.post(url + "/utterances", json=question).json()
    assert legacy["facts_revealed"] == ["timing", "concern"]
    # Asked again, the patient gives the gist of the worry rather than reciting it.
    assert first_sentence(summary["facts"]["concern"]) in legacy["reply"]["text"]
    assert client.post(url + "/utterances", json={**question, "trust_score": 101}).status_code == 422


def test_unknown_followup_remains_distinct_from_a_confirmed_fact(client):
    session = client.post("/api/v1/sessions", json={"case_id": "ankle-twist"}).json()
    url = f"/api/v1/sessions/{session['session_id']}"
    for question, topic in [("Do you use any recreational drugs?", "recreational_drugs"), ("Blood type?", "blood type")]:
        turn = client.post(url + "/utterances", json={"text": question}).json()
        assert turn["facts_revealed"] == []
        assert turn["trust_at_disclosure"] is None
        assert turn["unconfirmed_topics"] == [topic]
        assert turn["student_text"] == question
        assert client.get(url + "/debrief").json()["history"][-1] == turn


def test_withdrawn_patient_holds_back_history_and_relaxed_patient_volunteers_it(client):
    session = client.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
    url = f"/api/v1/sessions/{session['session_id']}"
    authored = client.get(url + "/debrief").json()["facts"]

    held_back = client.post(url + "/utterances", json={"text": "What happened?", "trust_score": 39}).json()
    assert held_back["facts_revealed"] == []
    assert held_back["unconfirmed_topics"] == ["mechanism"]
    assert authored["mechanism"] not in held_back["reply"]["text"]

    question = {"text": "When did it start?"}
    withdrawn = client.post(url + "/utterances", json={**question, "trust_score": 39}).json()
    assert withdrawn["facts_revealed"] == ["timing"]
    assert withdrawn["reply"]["text"].startswith("I'll keep it brief.")

    open_reply = client.post(url + "/utterances", json={**question, "trust_score": 64}).json()
    assert open_reply["facts_revealed"] == ["timing"]

    relaxed = client.post(url + "/utterances", json={**question, "trust_score": 65}).json()
    assert relaxed["facts_revealed"] == ["timing", "mechanism"]
    assert relaxed["trust_at_disclosure"] == 65
    assert authored["mechanism"] in relaxed["reply"]["text"]

    # Not on consecutive turns: a patient who offers something on every answer sounds scripted.
    for _ in range(2):
        repeated = client.post(url + "/utterances", json={**question, "trust_score": 65}).json()
        assert repeated["facts_revealed"] == ["timing"]
    repeated = client.post(url + "/utterances", json={**question, "trust_score": 65}).json()
    assert repeated["facts_revealed"] == ["timing", "progress"]
    small_talk = client.post(url + "/utterances", json={"text": "Nice weather today!", "trust_score": 100}).json()
    assert small_talk["facts_revealed"] == []


def test_paired_wrist_patients_share_disclosure_gates_and_answer_in_character(client):
    paths = []
    for patient in ("wrist-fall", "wrist-fall-maya"):
        state = client.post("/api/v1/sessions", json={"case_id": patient}).json()
        paths.append(f"/api/v1/sessions/{state['session_id']}")

    def ask(path, text, score=50):
        return client.post(path + "/utterances", json={"text": text, "trust_score": score}).json()

    nora, maya = paths
    nora_open = ask(nora, "Is there anything else?")
    maya_open = ask(maya, "Is there anything else?")
    assert nora_open["facts_revealed"] == []
    assert maya_open["facts_revealed"] == ["mechanism"]
    assert maya_open["volunteered_fact"] == "mechanism"
    for path in paths:
        held = ask(path, "Who do you live with?", 59)
        assert held["facts_revealed"] == []
        assert held["withheld_facts"] == ["household"]
        assert "sister" not in held["reply"]["text"]
        assert ask(path, "Who do you live with?", 60)["facts_revealed"] == ["household"]

    nora_where, maya_where = [ask(path, "Where does it hurt?") for path in paths]
    assert nora_where["facts_revealed"] == maya_where["facts_revealed"] == ["location"]
    assert nora_where["reply"]["text"] != maya_where["reply"]["text"]
    assert all("right wrist" in turn["reply"]["text"] and "thumb" in turn["reply"]["text"]
               for turn in (nora_where, maya_where))
