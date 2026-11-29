"""Playwright's presentation case service uses the real encounter and a fixed provider response."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from backend.dialogue_provider import ChatProvider
from backend.main import create_app


def complete(self, path, timeout, body=None):
    assert self.kind == "openai" and self.endpoint == "https://api.openai.com/v1"
    if path == "/models":
        return {"data": [{"id": self.model}]}
    assert path == "/chat/completions"
    data = json.loads(body["messages"][1]["content"])
    if "cited_facts" in data:
        answer = {"verdict": "accept", "issue": "", "fact_ids": list(data["cited_facts"])}
    else:
        answer = {"reply": data["facts"]["location"], "fact_ids": ["location"]}
    return {"choices": [{"message": {"content": json.dumps(answer)}}]}


patch.object(ChatProvider, "_request", complete).start()
directory = TemporaryDirectory()
app = create_app(teaching_path=Path(directory.name) / "teaching.sqlite3")
