"""Regenerate the wrist-fall debrief fixture from the real FastAPI case service.

Run from the repository root:  .venv/bin/python -W ignore src/debrief/fixtures/generate_wrist_session.py

Writes two files next to this script:
  wrist-fall-session.json  GET /api/v1/sessions/{id}/debrief, verbatim backend output.
  wrist-fall-fixture.json  A voice-style LogEvent stream in the trust/debrief log contract, plus sample
                           notes, plan and submitted diagnosis.

What is real and what is authored:
  * Every patient reply, facts_revealed, unconfirmed_topics, exam reaction, case_diagnosis and fact text
    comes from the backend. Each utterance is sent with the trust score frozen at the start of that turn,
    so the backend's trust gate (FACT_THRESHOLDS) decides what is withheld.
  * The per-turn trust deltas, reasons, feedback flags and the audio delivery of each reply are AUTHORED
    illustrations of the log contract. They are not scorer output.
"""
import io
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

import trimesh  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from backend.main import create_app  # noqa: E402
from test_encounter import RIGHT_EXTENSION, RIGHT_WRIST, cast  # noqa: E402

INITIAL_TRUST = 50
# Exchange 4 starts before exchange 3's async score lands: its disclosure uses the stale frozen score.
LATE_SCORE_BEFORE = {4}
JARGON = "Unexplained jargon: 'paresthesia' was not put into plain words."

# kind, text/target, authored trust rating, authored delivery of the patient's reply
SCRIPT = [
    ("ask", "What brings you in today?", (0, "Open question that let the patient tell her story.", None, None), "played"),
    ("ask", "When did it happen?", (0, "Neutral, relevant follow-up.", None, None), "played"),
    ("ask", "Why didn't you get it checked last night? Any paresthesia?",
     (-6, "Blaming wording ('Why didn't you get it checked last night?') followed by the patient asking to rephrase.", JARGON, None), "played"),
    ("ask", "I'm sorry, that sounds really painful. What worries you most about it?",
     (3, "Specific acknowledgement of her pain and an open invitation to share her worry.", None, None), "played"),
    ("ask", "What makes it worse?",
     (0, "Relevant factual question.", "Moved on without returning to the worry she held back.", "ex-4"), "played"),
    ("exam", (RIGHT_WRIST, None), None, "played"),
    ("exam", (RIGHT_EXTENSION, "wrist_extension"), None, "played"),
    ("ask", "Do you think it's broken?", (0, "Neutral question.", None, None), "played"),
    ("ask", "Any numbness or tingling in your fingers?", (0, "Plain-language version of the earlier question.", None, None), "played"),
    ("ask", "Do you take any medications?", (0, "Neutral, relevant question.", None, None), "cut_off"),
]


def main() -> None:
    start = int(datetime(2026, 11, 28, 9, 0, tzinfo=timezone.utc).timestamp() * 1000)
    log: list[dict] = []
    t = start
    trust = INITIAL_TRUST
    previous = INITIAL_TRUST  # running score before the latest delta
    with TestClient(create_app()) as client:
        manifest = client.get("/assets/manifest.json").json()
        item = next(a for a in manifest["assets"] if a["id"] == "adult-exam")
        scene = trimesh.load_scene(io.BytesIO(client.get(item["url"]).content), file_type="glb", process=False)
        session = client.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
        base = f"/api/v1/sessions/{session['session_id']}"
        log.append({"turn": 0, "speaker": "patient", "text": session["opening"]["text"], "delivery": "played", "t": t})
        for index, (kind, payload, rating, delivery) in enumerate(SCRIPT, start=1):
            exchange = f"ex-{index}"
            if kind == "ask":
                frozen = previous if index in LATE_SCORE_BEFORE else trust
                turn = client.post(base + "/utterances", json={"text": payload, "trust_score": frozen}).json()
                delta, reason, flag, flag_origin = rating
                after = max(0, min(100, trust + delta))
                t += 9000
                log.append({
                    "turn": index, "exchangeId": exchange, "caseSequence": turn["sequence"], "speaker": "student",
                    "text": payload, "trustAtDisclosure": frozen, "trustBefore": trust, "trustAfter": after, "trustReason": reason,
                    "trustSource": "mock", "feedbackFlag": flag, "feedbackExchangeId": flag_origin if flag else None, "t": t,
                })
                reply = turn["reply"]["text"]
                patient = {
                    "turn": index, "exchangeId": exchange, "caseSequence": turn["sequence"], "speaker": "patient",
                    "delivery": delivery, "trustAtDisclosure": frozen, "factsApproved": turn["facts_revealed"],
                }
                if delivery == "cut_off":
                    words = reply.split()
                    patient["text"] = " ".join(words[: max(3, len(words) // 3)]) + "—"
                else:
                    patient["text"] = reply
                    patient["factsRevealed"] = turn["facts_revealed"]
                t += 4000
                log.append({**patient, "t": t})
                previous, trust = trust, after
            else:
                target, maneuver = payload
                node, point = cast(scene, *target)
                body = {"node": node, "point": point, "asset": session["case"]["asset"], "action": "palpation"}
                if maneuver:
                    body.update(action="movement", maneuver=maneuver)
                turn = client.post(base + "/exams", json=body).json()
                what = f"asks for active {maneuver.replace('_', ' ')}" if maneuver else f"palpates the {turn['side']} {turn['region']}"
                t += 12000
                log.append({"turn": index, "exchangeId": exchange, "caseSequence": turn["sequence"], "speaker": "system", "text": f"[Doctor action: {what}]", "t": t})
                t += 1500
                log.append({"turn": index, "exchangeId": exchange, "caseSequence": turn["sequence"], "speaker": "patient", "text": turn["reply"]["text"], "delivery": delivery, "t": t})
        view = client.get(base + "/debrief").json()
    for field in ("case_diagnosis", "expected_facts", "facts"):
        assert field in view, f"backend /debrief lacks {field}"

    here = Path(__file__).parent
    (here / "wrist-fall-session.json").write_text(json.dumps(view, indent=2) + "\n", encoding="utf-8")
    diagnosis = "Suspected scaphoid fracture after a fall on the outstretched hand.\nAlternatives: distal radius fracture, wrist sprain."
    plan = "\n\n".join([
        "summary: 29-year-old baker, right wrist pain after a fall on wet steps yesterday evening.",
        f"differential: {diagnosis}",
        "investigations: Wrist X-ray with scaphoid views today.",
        "management: Splint in a thumb spica and give simple analgesia. Review in clinic.",
    ])
    fixture = {
        "personaId": "wrist-fall",
        "engine": "live",
        "provenance": "Patient replies, withheld and unanswered topics, exam reactions and the case diagnosis are real FastAPI output. Trust deltas, feedback flags, the late-arriving score for exchange 3 and the cut-off final reply are authored to illustrate the log contract. Notes, plan and diagnosis are sample text.",
        "diagnosis": diagnosis,
        "notes": "\n".join([
            "29F, R wrist pain after FOOSH on wet steps yesterday evening.",
            "Pain thumb side, worse bending back + gripping.",
            "Struggled with door key.",
            "Meds: paracetamol 500 mg last night.",
            "O/E: snuffbox tender (7/10), pain on active extension.",
        ]),
        "plan": plan,
        "log": log,
    }
    (here / "wrist-fall-fixture.json").write_text(json.dumps(fixture, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {len(view['history'])} backend turns and {len(log)} log events, final trust {trust}")


if __name__ == "__main__":
    main()
