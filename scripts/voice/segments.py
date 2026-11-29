"""List every authored line a patient can say, with its spoken delivery, for pre-rendered speech.

Run from the repository root:  .venv/bin/python scripts/voice/segments.py

Patient replies are built by joining these lines with single spaces, so speech for any reply can be assembled
from them. server/patient/speechCache.js adds the plan reactions from src/plan/planExtras.js.
"""
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.casebook import Casebook  # noqa: E402
from backend.conversation import LINES, MOODS, UNKNOWN_HISTORY, has_line, line_options  # noqa: E402
from backend.dialogue import AFFECTED_REGION, RATING_WORDS, UNKNOWN_FACT  # noqa: E402
from backend.exam import finding_reply  # noqa: E402
from backend.persona import CARDS  # noqa: E402

# Lines from the case engine itself rather than shared/patient-lines.json.
CLARIFICATIONS = [
    UNKNOWN_FACT,
    "Zero. It didn't hurt.",
    "That one didn't hurt.",
    "That one hurt.",
    "I can move it like that. It doesn't hurt.",
    "I can feel you pressing, but that doesn't hurt.",
    *(f"About a {word}." for word in RATING_WORDS[1:]),
]


# Exam metadata is passed to shared/patient-affect.js for selecting the same affect as the live route.
EXAM_LINES = ("light_tender", "tender_near", "pressed_too_hard")


def segments():
    book = Casebook(ROOT / "backend/cases")
    result = {}
    for case_id in (patient_id for patient_id, card in CARDS.items() if isinstance(card, dict) and "speech" in card):
        case = book.get(case_id)
        neutral = [case.opening, *case.history.values(), *case.patient_history.values(),
                   *UNKNOWN_HISTORY.values(), *CLARIFICATIONS]
        neutral += [aside.text for asides in case.asides.values() for aside in asides]
        # Every conversational line in every mood. A line with the student's own word in it is synthesized live,
        # and the station brief is for the student, not spoken.
        keys = {key for group in ("default", case_id, *(f"{case_id}:{mood}" for mood in MOODS))
                for key in LINES.get(group, {})} - {"brief", "repeat_lead", *EXAM_LINES}
        for mood in MOODS:
            neutral += [line for key in sorted(keys) if has_line(case_id, key, mood)
                        for line in line_options(case_id, key, mood) if "{term}" not in line]
            # The patient corrects a wrong name with their own first name, known ahead of time.
            neutral += [line.replace("{term}", name) for name in (case.patient_name.split()[0], case.patient_name)
                        for line in line_options(case_id, "wrong_name", mood)]
            neutral += [lead.strip() for lead in line_options(case_id, "repeat_lead", mood)]
        _, region = AFFECTED_REGION[case.clinical_id]
        for either in ("left", "right"):
            neutral += [f"I felt you pressing on my {either} {region}.", f"That was my {either} {region} moving."]
        # Conversation is spoken with the affect of the student's last turn, so it has none fixed here.
        spoken = [(text, None, None) for text in neutral]
        # A completed exam is spoken with the delivery of its verified pain score and the affect of the reaction.
        exam_replies = [finding_reply(case, finding) for finding in case.findings]
        exam_replies += [procedure.reply for procedure in book.procedures.values()]
        spoken += [(reply.text, reply.pain_score, reply.expression) for reply in exam_replies]
        # A press-and-hold palpation: a light touch on a tender spot, and pressing on after its pain reaction.
        tender = [finding for finding in case.findings if finding.action == "palpation" and finding.pain_score]
        for mood in MOODS:
            spoken += [(line, None, "concerned") for line in line_options(case_id, "light_tender", mood)]
            spoken += [(line, finding.pain_score, "wince")
                       for finding in tender for line in line_options(case_id, "pressed_too_hard", mood)]
            # Around a tender spot the patient is sore too, at half the spot's pain (backend/exam.py).
            spoken += [(line, math.ceil(finding.pain_score / 2), "wince")
                       for finding in tender for line in line_options(case_id, "tender_near", mood)]
        result[case_id] = [
            {"text": text, "exam": {"pain_score": score, "expression": expression} if expression is not None else None}
            for text, score, expression in dict.fromkeys(spoken)
        ]
    return result


if __name__ == "__main__":
    json.dump(segments(), sys.stdout, indent=1, ensure_ascii=False)
