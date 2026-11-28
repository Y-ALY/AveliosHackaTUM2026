"""Regenerate wrist-fall-session.json (a DebriefView) from the real FastAPI case service.

Run from the repository root:  .venv/bin/python src/debrief/fixtures/generate_wrist_session.py
Every reply in the output is genuine backend output (no network, in-process ASGI).
"""
import io
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

import trimesh  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from backend.main import create_app  # noqa: E402
from test_encounter import RIGHT_EXTENSION, RIGHT_WRIST, cast  # noqa: E402

# The third question is deliberately blaming and jargon-heavy so the fixture shows a trust drop.
# The left-wrist comparison press is deliberately skipped so the debrief shows a missed exam.
QUESTIONS = [
    "What brings you in today?",
    "When did it happen?",
    "Why didn't you get it checked last night? Any paresthesia?",
    "I'm sorry, that sounds really painful. What worries you most about it?",
    "What makes it worse?",
    "Any numbness or tingling in your fingers?",
    "Do you take any medications?",
]


def main() -> None:
    with TestClient(create_app()) as client:
        manifest = client.get("/assets/manifest.json").json()
        item = next(a for a in manifest["assets"] if a["id"] == "adult-exam")
        scene = trimesh.load_scene(io.BytesIO(client.get(item["url"]).content), file_type="glb", process=False)
        session = client.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
        base = f"/api/v1/sessions/{session['session_id']}"
        for text in QUESTIONS[:5]:
            client.post(base + "/utterances", json={"text": text}).raise_for_status()
        for target, maneuver in [(RIGHT_WRIST, None), (RIGHT_EXTENSION, "wrist_extension")]:
            node, point = cast(scene, *target)
            payload = {"node": node, "point": point, "asset": session["case"]["asset"], "action": "palpation"}
            if maneuver:
                payload.update(action="movement", maneuver=maneuver)
            client.post(base + "/exams", json=payload).raise_for_status()
        for text in QUESTIONS[5:]:
            client.post(base + "/utterances", json={"text": text}).raise_for_status()
        view = client.get(base + "/debrief").json()  # DebriefView: SessionView + case facts
        assert "facts" in view, "backend lacks GET /sessions/{id}/debrief"
    out = Path(__file__).with_name("wrist-fall-session.json")
    out.write_text(json.dumps(view, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {out} with {len(view['history'])} turns")


if __name__ == "__main__":
    main()
