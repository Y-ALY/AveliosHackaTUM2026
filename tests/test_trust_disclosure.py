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
    assert open_reply["facts_revealed"] == ["timing", "concern"]
    assert "rather leave" not in open_reply["reply"]["text"]
    assert client.get(url).json()["history"] == [guarded, open_reply]

    summary = client.get(url + "/debrief").json()
    assert summary["history"] == [guarded, open_reply]
    assert summary["facts"]["concern"] in open_reply["reply"]["text"]
    assert "instructor_diagnosis" not in summary
    assert "facts" not in client.get(url).json()

    legacy = client.post(url + "/utterances", json=question).json()
    assert legacy["reply"] == open_reply["reply"]
    assert client.post(url + "/utterances", json={**question, "trust_score": 101}).status_code == 422
