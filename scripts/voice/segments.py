"""List every authored line a patient can say, with its spoken delivery, for pre-rendered speech.

Run from the repository root:  .venv/bin/python scripts/voice/segments.py

Patient replies are built by joining these lines with single spaces, so speech for any reply can be assembled
from them. server/patient/speechCache.js adds the plan reactions from src/plan/planExtras.js.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.casebook import Casebook  # noqa: E402
from backend.conversation import LINES, UNKNOWN_HISTORY, line_options  # noqa: E402
from backend.dialogue import AFFECTED_REGION, NO_SPOT_EXAM, RATING_WORDS, UNKNOWN_FACT  # noqa: E402

CLARIFICATIONS = [
    "Which touch or movement did you mean?",
    "Do you mean how it feels right now? I haven't been examined yet.",
    "Which spot or movement did you mean? I don't remember that one.",
    "Do you mean the latest one there, or an earlier one?",
    "Which one do you mean, the last touch or movement, or an earlier one?",
    "Which spot do you mean?",
    "No, that's not where it hurts.",
    "Yes, it hurts there.",
    NO_SPOT_EXAM,
    UNKNOWN_FACT,
    "Zero. It didn't hurt.",
    "That one didn't hurt.",
    "That one hurt.",
    "I can move it like that. It doesn't hurt.",
    "I can feel you pressing, but that doesn't hurt.",
    *(f"About a {word}." for word in RATING_WORDS[1:]),
]


def delivery(pain_score):
    """Mirror painDelivery() in shared/patient-voice.js."""
    if pain_score is None or pain_score <= 3:
        return "neutral"
    if pain_score <= 6:
        return "strained"
    return "severe" if pain_score <= 8 else "extreme"


def segments():
    book = Casebook(ROOT / "backend/cases")
    result = {}
    for case_id in ("wrist-fall", "ankle-twist", "shoulder-overhead"):
        case = book.get(case_id)
        neutral = [case.opening, *case.history.values(), *UNKNOWN_HISTORY.values(), *CLARIFICATIONS]
        neutral += [aside.text for asides in case.asides.values() for aside in asides]
        neutral += [line for key in LINES["default"] if key != "repeat_lead" for line in line_options(case_id, key)]
        neutral += [lead.strip() for lead in line_options(case_id, "repeat_lead")]
        side, region = AFFECTED_REGION[case_id]
        for either in ("left", "right"):
            neutral += [f"I felt you pressing on my {either} {region}.", f"That was my {either} {region} moving."]
        spoken = [(text, "neutral") for text in neutral]
        # A completed exam is spoken with the delivery of its verified pain score.
        spoken += [(finding.reaction_text, delivery(finding.pain_score)) for finding in case.findings]
        spoken += [(procedure.reply.text, delivery(procedure.reply.pain_score)) for procedure in book.procedures.values()]
        result[case_id] = [{"text": text, "delivery": level} for text, level in dict.fromkeys(spoken)]
    return result


if __name__ == "__main__":
    json.dump(segments(), sys.stdout, indent=1, ensure_ascii=False)
