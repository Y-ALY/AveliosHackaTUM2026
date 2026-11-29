"""OpenAI-compatible providers that refuse strict JSON schemas (DeepSeek) fall back to JSON mode."""
import io
import json
from urllib.error import HTTPError

import pytest

from backend import dialogue_provider
from backend.dialogue_provider import ChatProvider, ProviderUnavailable

SCHEMA = {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}


def fake_server(monkeypatch, reply_to):
    sent = []

    def urlopen(request, timeout):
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
