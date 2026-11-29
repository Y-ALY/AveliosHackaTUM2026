"""OpenAI-compatible providers that refuse strict JSON schemas (DeepSeek) fall back to JSON mode."""
import io
import json
import ssl
from urllib.error import HTTPError

import pytest
from fastapi.testclient import TestClient

from backend import dialogue_provider
from backend.dialogue_provider import ChatProvider, ProviderUnavailable
from backend.main import create_app

SCHEMA = {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}


def fake_server(monkeypatch, reply_to):
    sent = []

    def urlopen(request, timeout, **tls):
        if "context" in tls:
            assert tls["context"].check_hostname and tls["context"].verify_mode == ssl.CERT_REQUIRED
        body = json.loads(request.data) if request.data else None
        sent.append((request.full_url, body))
        status, payload = reply_to(request.full_url, body)
        if status != 200:
            raise HTTPError(request.full_url, status, "error", {}, io.BytesIO(json.dumps(payload).encode()))
        return io.BytesIO(json.dumps(payload).encode())

    monkeypatch.setattr(dialogue_provider, "urlopen", urlopen)
    return sent


def chat(content):
    return {"choices": [{"message": {"content": content}}]}


def test_ollama_receives_the_answer_schema_in_its_prompt_and_format(monkeypatch):
    sent = fake_server(monkeypatch, lambda url, body: (200, {"message": {"content": '```json\n{"text":"Hello."}\n```'}}))
    provider = ChatProvider("ollama", "http://localhost:11434", "qwen3.5:4b")
    result = provider.generate("Be Nora.", {"question": "How are you?"}, SCHEMA, timeout=5, tokens=60)
    assert json.loads(result) == {"text": "Hello."}
    body = sent[0][1]
    assert body["format"] == SCHEMA
    assert json.loads(body["messages"][0]["content"].splitlines()[-1]) == SCHEMA


def test_a_refused_strict_schema_is_retried_in_json_mode(monkeypatch):
    def reply_to(url, body):
        if body["response_format"]["type"] == "json_schema":
            return 400, {"error": {"message": "This response_format type is unavailable now"}}
        return 200, chat('{"text": "My wrist hurts."}')
    sent = fake_server(monkeypatch, reply_to)
    provider = ChatProvider("openai-compatible", "https://api.example.test/v1", "deepseek-chat", "secret")
    assert provider.generate("Be Nora.", {"question": "Why are you here?"}, SCHEMA, timeout=5, tokens=60) == '{"text": "My wrist hurts."}'
    assert [body["response_format"]["type"] for _, body in sent] == ["json_schema", "json_object"]
    assert json.dumps(SCHEMA) in sent[1][1]["messages"][0]["content"]


def test_other_failures_are_not_retried(monkeypatch):
    sent = fake_server(monkeypatch, lambda url, body: (401, {"error": {"message": "bad key"}}))
    provider = ChatProvider("openai-compatible", "https://api.example.test/v1", "deepseek-chat", "wrong")
    with pytest.raises(ProviderUnavailable):
        provider.generate("Be Nora.", {}, SCHEMA, timeout=5, tokens=60)
    assert len(sent) == 1


def test_a_reachable_openai_compatible_server_is_ready_even_if_it_lists_an_alias(monkeypatch):
    fake_server(monkeypatch, lambda url, body: (200, {"data": [{"id": "deepseek-flash"}]}))
    assert ChatProvider("openai-compatible", "https://api.example.test/v1", "deepseek-chat").ready()


def test_openai_uses_verified_certifi_bundle_only_when_no_ca_is_configured(monkeypatch):
    paths = ssl.get_default_verify_paths()._replace(cafile=None, capath=None)
    monkeypatch.setattr(ssl, "get_default_verify_paths", lambda: paths)
    monkeypatch.delenv(paths.openssl_cafile_env, raising=False)
    monkeypatch.delenv(paths.openssl_capath_env, raising=False)
    tls_options = []

    def capture(request, timeout, **tls):
        tls_options.append(tls)
        return io.BytesIO(b'{"data":[{"id":"demo"}]}')

    monkeypatch.setattr(dialogue_provider, "urlopen", capture)
    provider = ChatProvider("openai", "https://api.openai.com/v1", "demo", "demo-test-only")
    assert provider.ready()
    context = tls_options.pop()["context"]
    assert context.cert_store_stats()["x509_ca"] > 0
    assert context.check_hostname and context.verify_mode == ssl.CERT_REQUIRED
    monkeypatch.setenv(paths.openssl_cafile_env, "/configured/ca.pem")
    assert provider.ready() and tls_options == [{}]


@pytest.mark.parametrize("failure", [401, 429, "disconnected"])
def test_presentation_continues_same_case_offline_after_failure(monkeypatch, tmp_path, failure):
    monkeypatch.setenv("PRESENTATION_MODE", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "demo-test-only")
    monkeypatch.setenv("EVALUATION_MODEL", "assessment-test")
    monkeypatch.setenv("PATIENT_DIALOGUE_URL", "http://localhost:11434")
    monkeypatch.setenv("PATIENT_LLM_BASE_URL", "http://localhost:11434")
    monkeypatch.setenv("PATIENT_LLM_MODEL", "qwen")
    unavailable = False

    def reply_to(url, body):
        assert url == "https://api.openai.com/v1/chat/completions"
        assert body["model"] == "gpt-4o-mini"
        if unavailable:
            if failure == "disconnected":
                raise ConnectionError
            return failure, {}
        schema = body["response_format"]["json_schema"]["schema"]
        assert schema["additionalProperties"] is False and schema["required"] == list(schema["properties"])
        assert all("default" not in field for field in schema["properties"].values())
        if schema["title"] == "Draft":
            return 200, chat(json.dumps({"reply": "I fell on my right hand.", "fact_ids": ["mechanism"]}))
        assert schema["title"] == "Verdict"
        return 200, chat(json.dumps({"verdict": "accept", "fact_ids": ["mechanism"], "issue": ""}))

    sent = fake_server(monkeypatch, reply_to)
    with TestClient(create_app(teaching_path=tmp_path / "presentation.db")) as api:
        health = api.get("/api/v1/dialogue-health?check_models=false").json()
        assert health["provider"] == health["evaluation_provider"] == health["presentation_mode"] == "openai"
        assert health["evaluation_model"] == "assessment-test" and health["bulk_evaluation_safe"] is False
        def start(case_text=False):
            state = api.post("/api/v1/sessions", json={"case_id": "wrist-fall", "case_text": case_text}).json()
            assert state["case_text"] is case_text
            return "/api/v1/sessions/" + state["session_id"]

        path = start()
        other = start()
        offline = start(case_text=True)
        performed = api.post(path + "/utterances", json={"text": "Which hand did you land on?"}).json()
        assert performed["interpreter"] == "generated" and performed["facts_revealed"] == ["mechanism"]
        unavailable = True
        failed = api.post(path + "/utterances", json={"text": "What happened at the time of the fall?"})
        assert failed.status_code == 503 and failed.headers["X-Patient-Dialogue-Error"] == "1"
        assert len(sent) == 3
        work = {"notes": "", "plan": "Splint.", "diagnosis": "", "transcript_refs": []}
        if failure == 429:
            assert api.post(path + "/submission", json={**work, "student": "Demo"}).status_code == 201

        for _ in range(2):
            state = api.post(path + "/case-text").json()
            assert state["case_text"] and not state["generated_dialogue"]
            assert state["history"] == [performed]
        assert api.get(other).json()["generated_dialogue"]
        assert not api.get(offline).json()["generated_dialogue"]
        turn = api.post(path + "/utterances", json={"text": "Where does it hurt?"}).json()
        assert turn["sequence"] == 2 and turn["interpreter"] == "local"
        exam = api.post(path + "/exams", json={"asset": state["case"]["asset"], "action": "regional",
                                              "option_id": "palpate-right-wrist"})
        exam.raise_for_status()
        counseling = api.post(path + "/utterances", json={"phase": "plan", "text": "Please wear a splint."}).json()
        assert counseling["counseling"]["next_step"]
        assert len(api.get(path + "/debrief").json()["history"]) == 4
        assert api.post(path + "/evaluation", json=work).status_code == 503
        assert api.post(path + "/submission", json={**work, "student": "Demo"}).status_code == 201
        assert api.post("/api/v1/teaching/submissions/" + state["session_id"] + "/evaluation").status_code == 503
        assert len(sent) == 3


def test_maya_answers_routine_questions_and_recovers_from_unverified_reply(monkeypatch, tmp_path):
    monkeypatch.setenv("PRESENTATION_MODE", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "test")
    # A rejected draft must never enter the transcript; no automatic regeneration is necessary.
    def unverified(url, body):
        schema = body["response_format"]["json_schema"]["schema"]
        output = {"reply": "My ankle is broken.", "fact_ids": ["location"]} if schema["title"] == "Draft" else {
            "verdict": "reject", "fact_ids": [], "issue": "Unsupported diagnosis and site"}
        return 200, chat(json.dumps(output))

    sent = fake_server(monkeypatch, unverified)
    with TestClient(create_app(teaching_path=tmp_path / "presentation.db")) as api:
        state = api.post("/api/v1/sessions", json={"case_id": "wrist-fall-maya"}).json()
        path = f"/api/v1/sessions/{state['session_id']}"
        def ask(text):
            response = api.post(path + "/utterances", json={"text": text, "trust_score": 50})
            response.raise_for_status()
            return response.json()

        for question, expected_fact, words in (
            ("What's your name?", "identity", "Maya Keller"),
            ("What brings you in today?", "chief_complaint", "wrist"),
            ("Why does it hurt?", "mechanism", "wet steps"),
        ):
            turn = ask(question)
            assert turn["facts_revealed"] == [expected_fact] and words in turn["reply"]["text"]
            assert not sent

        recovered = ask("Can you describe where the pain is?")
        assert recovered["interpreter"] == "local" and "ankle" not in recovered["reply"]["text"]
        assert [body["response_format"]["json_schema"]["schema"]["title"] for _, body in sent] == ["Draft", "Verdict"]
        assert "ankle is broken" not in api.get(path).text
        assert not api.get(path).json()["case_text"]
