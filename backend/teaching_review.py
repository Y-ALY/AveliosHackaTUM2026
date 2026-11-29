"""Teacher review of a submitted consultation: the case key for comparison, and the teacher's saved feedback.

Kept separate from teaching.py: it only reads submissions and adds its own feedback table to the same database.
"""
import json
import math
from pathlib import Path
from contextlib import closing
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import Field, StringConstraints, model_validator

from .casebook import Casebook
from .evaluation_models import EvaluationPayload
from .evaluator import Evaluator, evidence_key, inputs
from .models import Input
from .teaching import TeachingStore, normalise_code

Comment = Annotated[str, Field(max_length=4000)]
Color = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
Point = tuple[Annotated[float, Field(ge=0, le=1)], Annotated[float, Field(ge=0, le=1)]]


class TurnFeedback(Input):
    mark: Literal["good", "improve"] | None = None
    note: Comment = ""
    quote: Comment = ""


class TranscriptAnnotation(Input):
    id: UUID
    sequence: Annotated[int, Field(ge=0)]
    speaker: Literal["patient", "student"]
    start: Annotated[int, Field(ge=0)]
    end: Annotated[int, Field(gt=0)]
    kind: Literal["highlight", "strike", "comment"]
    note: Comment = ""
    follow_up: Comment = ""

    @model_validator(mode="after")
    def check_range(self):
        if self.end <= self.start:
            raise ValueError("The selected passage must have an end after its start.")
        return self


class Stroke(Input):
    tool: Literal["pen", "highlighter", "eraser"]
    color: Color
    width: Annotated[float, Field(gt=0, le=0.2)]
    points: Annotated[list[Point], Field(min_length=1, max_length=4000)]


class Board(Input):
    background: Literal["body", "blank"] = "body"
    strokes: Annotated[list[Stroke], Field(max_length=600)] = []


# Grade bands shared with the browser (shared/grading.js), so the list and the review always agree.
GRADING = json.loads((Path(__file__).resolve().parents[1] / "shared" / "grading.json").read_text(encoding="utf-8"))
Criterion = Literal["history", "communication", "examination", "reasoning"]
assert list(Criterion.__args__) == GRADING["criteria"], "shared/grading.json criteria must match Criterion"
MAX_POINTS = len(GRADING["criteria"]) * GRADING["max_score_per_criterion"]


class Grade(Input):
    """The teacher's rubric: a 1-5 score per criterion. The overall grade follows from the points."""
    scores: dict[Criterion, Annotated[int, Field(ge=1, le=GRADING["max_score_per_criterion"])]] = {}


def overall_grade(scores: dict, penalty: int = 0) -> dict | None:
    """Overall grade from the rubric scores, or None until every criterion is scored.

    penalty: points deducted before banding. Reserved for the penalty feature; 0 until it lands.
    Mirrors overallGrade in shared/grading.js.
    """
    if any(key not in scores for key in GRADING["criteria"]):
        return None
    raw = sum(scores[key] for key in GRADING["criteria"])
    points = max(0, raw - penalty)
    band = next(band for band in GRADING["bands"] if points >= math.ceil(band["min_percent"] * MAX_POINTS / 100))
    return {"rating": band["rating"], "points": points, "raw": raw, "penalty": penalty, "max": MAX_POINTS}


class Feedback(Input):
    ai_draft: bool = False
    went_well: Comment = ""
    to_improve: Comment = ""
    notes: Comment = ""
    turns: Annotated[dict[str, TurnFeedback], Field(max_length=400)] = {}
    annotations: Annotated[list[TranscriptAnnotation], Field(max_length=1200)] = []
    board: Board = Board()
    grade: Grade = Grade()
    # Sequences of turns whose recorded communication deduction the teacher judged a false positive.
    dismissed_penalties: Annotated[list[Annotated[int, Field(ge=1)]], Field(max_length=400)] = []


def review_router(store: TeachingStore, casebook: Casebook, evaluator: Evaluator) -> APIRouter:
    router = APIRouter(prefix="/api/v1/teaching")

    connect = store.connect

    def submission(db, session_id: UUID) -> dict:
        row = db.execute("SELECT data FROM submissions WHERE id = ?", (str(session_id),)).fetchone()
        if row is None:
            raise HTTPException(404, "Submission not found")
        return json.loads(row[0])

    def saved_feedback(db, session_id: UUID) -> dict | None:
        row = db.execute("SELECT data FROM feedback WHERE id = ?", (str(session_id),)).fetchone()
        return json.loads(row[0]) if row else None

    @router.get("/submissions/{session_id}/review")
    def review(session_id: UUID):
        with closing(connect()) as db:
            record = submission(db, session_id)
            saved = saved_feedback(db, session_id)
            row = db.execute("SELECT data FROM evaluations WHERE id=? AND evidence_key=?",
                             (str(session_id), record.get("evaluation_key"))).fetchone()
        evaluation = json.loads(row[0]) if row else None
        case = submitted_case(record)
        heard = {cue["id"] for cue in evaluation["cues_analysis"]} if evaluation else set()
        unheard = [cue.model_dump(include={"id", "cue_type", "trigger"}) for cue in case.hidden_cues
                   if cue.id not in heard] if evaluation else []
        return {**case_key(case, saved), "evaluation": evaluation, "unheard_cues": unheard}

    def submitted_case(record: dict):
        summary = record["session"]["case"]
        case = casebook.get(summary["id"], summary["version"]) or store.case(summary["id"], summary["version"])
        if case is None:
            raise HTTPException(404, "The case for this submission is no longer available.")
        return case

    @router.post("/submissions/{session_id}/evaluation", response_model=EvaluationPayload)
    def evaluate(session_id: UUID):
        with closing(connect()) as db:
            record = submission(db, session_id)
        data = inputs(submitted_case(record), casebook, record["session"], record)
        payload = evaluator.generate(str(session_id), data)
        key = evidence_key(data)
        if record.get("evaluation_key") != key:
            with closing(connect()) as db:
                db.execute("UPDATE submissions SET data=json_set(data,'$.evaluation_key',?) WHERE id=?", (key, str(session_id)))
        return payload

    def case_key(case, saved: dict | None) -> dict:
        return {
            "facts": case.history,
            "expected_facts": case.overview,
            "diagnosis": case.instructor_diagnosis,
            "prepared_exams": casebook.prepared_exams(case),
            "asides": case.aside_texts(),
            "feedback": saved,
        }

    @router.put("/submissions/{session_id}/feedback")
    def save(session_id: UUID, feedback: Feedback):
        record = {**feedback.model_dump(mode="json"), "updated_at": datetime.now(timezone.utc).isoformat()}
        with closing(connect()) as db:
            session = submission(db, session_id)["session"]
            # Editing after sending keeps the review sent: the student always sees the latest version.
            previous = saved_feedback(db, session_id)
            if previous and previous.get("sent_at"):
                record["sent_at"] = previous["sent_at"]
                record["ai_draft"] = False
            dialogue = {(0, "patient"): session["opening"]["text"]}
            for turn in session["history"]:
                if turn["kind"] == "dialogue":
                    dialogue[(turn["sequence"], "student")] = turn.get("student_text") or ""
                    dialogue[(turn["sequence"], "patient")] = turn["reply"]["text"]
            ids = set()
            for annotation in feedback.annotations:
                text = dialogue.get((annotation.sequence, annotation.speaker), "")
                # Browser range offsets are UTF-16 code units.
                if annotation.id in ids or annotation.end > len(text.encode("utf-16-le")) // 2:
                    raise HTTPException(422, "An annotation no longer matches the transcript.")
                ids.add(annotation.id)
            db.execute("INSERT OR REPLACE INTO feedback VALUES (?, ?)", (str(session_id), json.dumps(record)))
        return summary(record, session)

    @router.post("/submissions/{session_id}/send")
    def send(session_id: UUID):
        """Release the review to the student. Sending again keeps the first sent time."""
        with closing(connect()) as db:
            session = submission(db, session_id)["session"]
            saved = saved_feedback(db, session_id)
            if saved is None:
                raise HTTPException(409, "Write some feedback or a grade before sending the review.")
            saved.setdefault("sent_at", datetime.now(timezone.utc).isoformat())
            saved["ai_draft"] = False
            db.execute("UPDATE feedback SET data = ? WHERE id = ?", (json.dumps(saved), str(session_id)))
        return summary(saved, session)

    @router.get("/reviews/code/{code}")
    def find_review(code: str):
        """Find a consultation by the review code the student was given when they submitted it."""
        with closing(connect()) as db:
            row = db.execute("SELECT session_id FROM review_codes WHERE code = ?", (normalise_code(code),)).fetchone()
        if row is None:
            raise HTTPException(404, "No consultation has this review code. Check the code and try again.")
        return {"session_id": row[0]}

    @router.get("/reviews/{session_id}")
    def student_review(session_id: UUID):
        """The student's read-only copy. Only reviews the teacher has sent are available."""
        with closing(connect()) as db:
            record = submission(db, session_id)
            saved = saved_feedback(db, session_id)
        if not saved or not saved.get("sent_at"):
            raise HTTPException(404, "Your teacher has not sent this review yet.")
        record.pop("evaluation_key", None)
        return {"submission": record, "review": case_key(submitted_case(record), saved)}

    @router.get("/feedback")
    def reviewed():
        """Session id -> last update and grade, so the submission list can show reviewed and graded consultations."""
        with closing(connect()) as db:
            rows = db.execute("SELECT feedback.id, feedback.data, submissions.data FROM feedback "
                              "JOIN submissions ON submissions.id = feedback.id").fetchall()
        return {row_id: summary(json.loads(data), json.loads(record)["session"]) for row_id, data, record in rows}

    return router


def penalty_points(session: dict, feedback: dict) -> int:
    """Communication deductions the case service recorded, less those the teacher dismissed.

    Each incident is one point and at most one per exchange (docs/superpowers/specs/2026-11-28-communication-penalties.md).
    """
    dismissed = set(feedback.get("dismissed_penalties") or [])
    return sum(int(turn["communication_incident"].get("points", 1)) for turn in session.get("history", [])
               if turn.get("communication_incident") and turn["sequence"] not in dismissed)


def summary(feedback: dict, session: dict) -> dict:
    # Grades saved before the overall grade was computed may still hold a hand-picked "rating": it is ignored.
    scores = {} if feedback.get("ai_draft") else (feedback.get("grade") or {}).get("scores") or {}
    penalty = penalty_points(session, feedback)
    grade = overall_grade(scores, penalty)
    return {"updated_at": feedback["updated_at"], "rating": grade["rating"] if grade else None,
            "score": grade["points"] if grade else None, "max_score": grade["max"] if grade else None,
            "penalty": penalty, "sent_at": feedback.get("sent_at"), "rubric_scores": scores,
            "ai_draft": bool(feedback.get("ai_draft"))}
