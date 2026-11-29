"""Structured text generation. Providers know nothing about the patient or encounter."""

import json
import os
import ssl
from dataclasses import dataclass, field, replace
from typing import Protocol
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import certifi


class ProviderUnavailable(RuntimeError):
    pass


class InvalidOutput(ValueError):
    pass


class TextProvider(Protocol):
    kind: str
    model: str
    context_tokens: int

    def generate(self, system: str, data: dict, schema: dict, *, timeout: float, tokens: int) -> str: ...

    def ready(self) -> bool: ...


@dataclass(frozen=True)
class ChatProvider:
    kind: str
    endpoint: str
    model: str
    api_key: str = field(default="", repr=False)
    context_tokens: int = 4096

    @classmethod
    def for_evaluation(cls, dialogue: TextProvider) -> TextProvider:
        if os.getenv("PRESENTATION_MODE") == "openai" and isinstance(dialogue, cls):
            return replace(dialogue, model=os.getenv("EVALUATION_MODEL") or "gpt-4o-mini")
        if not any(os.getenv("EVALUATION_" + key) for key in ("PROVIDER", "URL", "MODEL", "API_KEY", "CONTEXT")):
            return dialogue
        kind = os.getenv("EVALUATION_PROVIDER") or (dialogue.kind if dialogue.kind != "authored" else "ollama")
        if kind not in {"authored", "ollama", "openai-compatible"}:
            raise ValueError("Unsupported EVALUATION_PROVIDER")
        if isinstance(dialogue, cls) and dialogue.kind == kind:
            defaults = dialogue
        else:
            defaults = cls(kind, "http://127.0.0.1:11434" if kind == "ollama" else "http://127.0.0.1:8080/v1",
                           "qwen2.5:3b" if kind == "ollama" else "qwen3-4b-instruct", context_tokens=8192)
        endpoint = os.getenv("EVALUATION_URL", defaults.endpoint).rstrip("/")
        # A changed destination must use its own credential.
        key = os.getenv("EVALUATION_API_KEY", defaults.api_key if endpoint == defaults.endpoint else "")
        return cls(kind, endpoint, os.getenv("EVALUATION_MODEL", defaults.model), key,
                   int(os.getenv("EVALUATION_CONTEXT", str(defaults.context_tokens))))

    @classmethod
    def from_env(cls) -> "ChatProvider":
        if os.getenv("PRESENTATION_MODE") == "openai":
            return cls("openai", "https://api.openai.com/v1", os.getenv("PATIENT_DIALOGUE_MODEL") or "gpt-4o-mini",
                       os.getenv("OPENAI_API_KEY", "").strip(), context_tokens=16000)
        if not any(os.getenv(name) for name in (
            "PATIENT_DIALOGUE_PROVIDER", "PATIENT_DIALOGUE_URL", "PATIENT_DIALOGUE_MODEL",
        )):
            local = cls("openai-compatible", "http://127.0.0.1:8080/v1", "qwen3-4b-instruct",
                        context_tokens=int(os.getenv("PATIENT_DIALOGUE_CONTEXT", "4096")))
            if local.ready():
                return local
        kind = os.getenv("PATIENT_DIALOGUE_PROVIDER") or "ollama"
        if kind not in {"ollama", "openai-compatible", "authored"}:
            raise ValueError("Unsupported PATIENT_DIALOGUE_PROVIDER")
        return cls(
            kind,
            os.getenv("PATIENT_DIALOGUE_URL", "http://127.0.0.1:11434" if kind == "ollama"
                      else "http://127.0.0.1:8080/v1").rstrip("/"),
            os.getenv("PATIENT_DIALOGUE_MODEL", "qwen2.5:3b"),
            os.getenv("PATIENT_DIALOGUE_API_KEY", ""),
            int(os.getenv("PATIENT_DIALOGUE_CONTEXT", "4096")),
        )

    def _request(self, path: str, timeout: float, body: dict | None = None) -> dict:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = "Bearer " + self.api_key
        request = Request(self.endpoint + path, headers=headers,
                          data=json.dumps(body).encode() if body is not None else None)
        try:
            tls = {}
            if self.kind == "openai":
                paths = ssl.get_default_verify_paths()
                # Some python.org macOS installs have no CA bundle until Install Certificates is run.
                if not (paths.cafile or paths.capath or os.getenv(paths.openssl_cafile_env) or os.getenv(paths.openssl_capath_env)):
                    tls["context"] = ssl.create_default_context(cafile=certifi.where())
            with urlopen(request, timeout=timeout, **tls) as response:
                return json.loads(response.read(1_000_000))
        except (OSError, URLError) as error:
            raise ProviderUnavailable from error
        except (ValueError, UnicodeError) as error:
            raise InvalidOutput from error

    def ready(self) -> bool:
        if self.kind == "authored" or (self.kind == "openai" and not self.api_key):
            return False
        try:
            if self.kind == "ollama":
                names = [item["name"] for item in self._request("/api/tags", 1.5)["models"]]
                name = self.model if ":" in self.model.rsplit("/", 1)[-1] else self.model + ":latest"
            else:
                names = [item["id"] for item in self._request("/models", 1.5)["data"]]
                if self.kind == "openai":
                    return self.model in names
                # Hosted services may serve aliases they do not list (DeepSeek serves deepseek-chat but lists
                # deepseek-flash), so a reachable OpenAI-compatible server counts as ready. A wrong model name still
                # fails on the first reply.
                return isinstance(names, list)
            return name in names
        except (ProviderUnavailable, InvalidOutput, KeyError, TypeError):
            return False

    def preload(self) -> None:
        """Load the configured Ollama model without sending any encounter data."""
        self._request("/api/chat", 15, {
            "model": self.model, "messages": [], "options": {"num_ctx": self.context_tokens},
        })

    def generate(self, system: str, data: dict, schema: dict, *, timeout: float, tokens: int) -> str:
        messages = [
            {"role": "system", "content": system},
            {"role": "user", "content": json.dumps(data, ensure_ascii=False, separators=(",", ":"))},
        ]
        try:
            if self.kind == "ollama":
                # Some local runners accept format but return free text unless the model also sees the schema.
                messages[0]["content"] += (
                    "\nReturn only compact JSON, with no Markdown. Include all required keys, even for null or an empty list. "
                    "Match the types in this schema exactly:\n" + json.dumps(schema, separators=(",", ":"))
                )
                response = self._request("/api/chat", timeout, {
                    "model": self.model, "messages": messages, "stream": False, "think": False, "format": schema,
                    "options": {"temperature": 0, "num_ctx": self.context_tokens, "num_predict": tokens},
                })
                content = response["message"]["content"]
                if not isinstance(content, str):
                    raise InvalidOutput
                content = content.strip()
                if content.startswith("```json\n") and content.endswith("\n```"):
                    return content.removeprefix("```json\n").removesuffix("\n```")
                return content
            body = {"model": self.model, "messages": messages, "temperature": 0, "max_tokens": tokens}
            if self.kind == "openai":
                if not self.api_key:
                    raise ProviderUnavailable
                body["max_completion_tokens"] = body.pop("max_tokens")
                schema = openai_schema(schema)
            try:
                response = self._request("/chat/completions", timeout, {**body, "response_format": {
                    "type": "json_schema", "json_schema": {"name": "patient_output", "strict": True, "schema": schema},
                }})
            except ProviderUnavailable as error:
                # Some OpenAI-compatible services (DeepSeek) refuse strict schemas but support JSON mode. Retry once
                # with the schema in the instructions; the generator still validates the output against it.
                if self.kind == "openai" or not (isinstance(error.__cause__, HTTPError) and error.__cause__.code == 400):
                    raise
                schema_note = "Reply with one JSON object only, matching this JSON schema:\n" + json.dumps(schema)
                response = self._request("/chat/completions", timeout, {
                    **body, "response_format": {"type": "json_object"},
                    "messages": [{"role": "system", "content": f"{system}\n\n{schema_note}"}, messages[1]],
                })
            content = response["choices"][0]["message"]["content"]
            if not isinstance(content, str):
                raise InvalidOutput("No structured model output")
            return content
        except (KeyError, IndexError, TypeError) as error:
            raise InvalidOutput from error


def openai_schema(value):
    """Close every object in the wire schema; Pydantic still validates the returned data."""
    if isinstance(value, list):
        return [openai_schema(item) for item in value]
    if not isinstance(value, dict):
        return value
    schema = {key: openai_schema(item) for key, item in value.items() if key != "default"}
    if schema.get("type") == "object":
        schema["additionalProperties"] = False
        schema["required"] = list(schema["properties"])
    return schema
