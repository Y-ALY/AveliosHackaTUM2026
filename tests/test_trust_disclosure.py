import pytest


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
    assert legacy["reply"] == open_reply["reply"]
    assert client.post(url + "/utterances", json={**question, "trust_score": 101}).status_code == 422


def test_unknown_followup_remains_distinct_from_a_confirmed_fact(client):
    session = client.post("/api/v1/sessions", json={"case_id": "ankle-twist"}).json()
    url = f"/api/v1/sessions/{session['session_id']}"
    for question, topic in [("Who do you live with?", "household"), ("Blood type?", "blood type")]:
        turn = client.post(url + "/utterances", json={"text": question}).json()
        assert turn["facts_revealed"] == []
        assert turn["trust_at_disclosure"] is None
        assert turn["unconfirmed_topics"] == [topic]
        assert turn["student_text"] == question
        assert client.get(url + "/debrief").json()["history"][-1] == turn
