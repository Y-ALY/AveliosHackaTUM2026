"""Teacher review of a submitted consultation: the case key for comparison, and the teacher's saved feedback.

Kept separate from teaching.py: it only reads submissions and adds its own feedback table to the same database.
"""
import json
from contextlib import closing
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import Field, StringConstraints

from .casebook import Casebook
from .models import Input
from .teaching import TeachingStore

Comment = Annotated[str, Field(max_length=4000)]
Color = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
Point = tuple[Annotated[float, Field(ge=0, le=1)], Annotated[float, Field(ge=0, le=1)]]


class TurnFeedback(Input):
    mark: Literal["good", "improve"] | None = None
    note: Comment = ""


class Stroke(Input):
    tool: Literal["pen", "highlighter", "eraser"]
    color: Color
    width: Annotated[float, Field(gt=0, le=0.2)]
    points: Annotated[list[Point], Field(min_length=1, max_length=4000)]


class Board(Input):
    background: Literal["body", "blank"] = "body"
    strokes: Annotated[list[Stroke], Field(max_length=600)] = []


class Feedback(Input):
    went_well: Comment = ""
    to_improve: Comment = ""
    notes: Comment = ""
    turns: Annotated[dict[str, TurnFeedback], Field(max_length=400)] = {}
    board: Board = Board()


def review_router(store: TeachingStore, casebook: Casebook) -> APIRouter:
    router = APIRouter(prefix="/api/v1/teaching")

    def connect():
        db = store.connect()
        db.execute("CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
        return db

    def submission(db, session_id: UUID) -> dict:
        row = db.execute("SELECT data FROM submissions WHERE id = ?", (str(session_id),)).fetchone()
        if row is None:
            raise HTTPException(404, "Submission not found")
        return json.loads(row[0])

    @router.get("/submissions/{session_id}/review")
    def review(session_id: UUID):
        with closing(connect()) as db:
            record = submission(db, session_id)
            saved = db.execute("SELECT data FROM feedback WHERE id = ?", (str(session_id),)).fetchone()
        summary = record["session"]["case"]
        case = casebook.get(summary["id"], summary["version"]) or store.case(summary["id"], summary["version"])
        if case is None:
            raise HTTPException(404, "The case for this submission is no longer available.")
        labels = {key: procedure.label for key, procedure in casebook.procedures.items()}
        # Exams with an authored finding: built-in case findings and teacher-written regional findings.
        prepared = {finding.option_id: finding.finding for finding in case.findings}
        prepared.update(case.regional_findings)
        return {
            "facts": case.history,
            "expected_facts": case.overview,
            "diagnosis": case.instructor_diagnosis,
            "prepared_exams": [{"id": key, "label": labels.get(key, key.replace("-", " ")), "finding": text}
                               for key, text in prepared.items()],
            "feedback": json.loads(saved[0]) if saved else None,
        }

    @router.put("/submissions/{session_id}/feedback")
    def save(session_id: UUID, feedback: Feedback):
        record = {**feedback.model_dump(), "updated_at": datetime.now(timezone.utc).isoformat()}
        with closing(connect()) as db:
            submission(db, session_id)
            db.execute("INSERT OR REPLACE INTO feedback VALUES (?, ?)", (str(session_id), json.dumps(record)))
        return {"updated_at": record["updated_at"]}

    @router.get("/feedback")
    def reviewed():
        """Session id -> last update, so the submission list can show which consultations have feedback."""
        with closing(connect()) as db:
            return {row_id: json.loads(data)["updated_at"] for row_id, data in db.execute("SELECT id, data FROM feedback")}

    return router
