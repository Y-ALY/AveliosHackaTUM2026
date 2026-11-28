"""Loopback case API for synthetic evaluations, with raw model outputs on stdout."""

import argparse
import json
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

import uvicorn

from backend.dialogue_provider import ChatProvider
from backend.main import create_app


@dataclass(frozen=True)
class TracedProvider(ChatProvider):
    def generate(self, system, data, schema, *, timeout, tokens):
        start = perf_counter()
        raw = super().generate(system, data, schema, timeout=timeout, tokens=tokens)
        print(json.dumps({
            "stage": schema.get("title"), "question": data.get("learner"),
            "elapsed_ms": round(1000 * (perf_counter() - start)), "output": raw,
        }, ensure_ascii=False), flush=True)
        return raw


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=18001)
    args = parser.parse_args()
    provider = TracedProvider.from_env()
    if provider.kind == "authored":
        parser.error("Select a generation provider to trace")
    with TemporaryDirectory() as directory:
        uvicorn.run(create_app(teaching_path=Path(directory) / "evaluation.sqlite3", text_provider=provider),
                    host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
