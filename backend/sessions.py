from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date
from random import choice
from threading import Lock
from uuid import UUID, uuid4

from .casebook import Case
from .conversation import LINES, opening_text
from .results_visit import RESULTS, ResultsState
from .exam import ExamRecord
from .models import DialogueTurn, EncounterWrite, ExamTurn, Reply, SelectionView, SessionView
from .symptoms import onset_reply


class UnknownSessionError(LookupError):
    pass


@dataclass
class Session:
    case: Case
    mood: str = "calm"
    generated_dialogue: bool = False
    id: UUID = field(default_factory=uuid4)
    history: list[DialogueTurn | ExamTurn] = field(default_factory=list)
    exams: dict[UUID, ExamRecord] = field(default_factory=dict)
    revision: int = 1
    selections: dict[UUID, SelectionView] = field(default_factory=dict)
    writes: dict[tuple[str, UUID], tuple[EncounterWrite, DialogueTurn | ExamTurn | SelectionView]] = field(default_factory=dict)
    lock: Lock = field(default_factory=Lock, repr=False)
    # The results visit, once the student has come back with the imaging result.
    results: ResultsState | None = None

    def view(self) -> SessionView:
        return SessionView(
            session_id=self.id,
            case=self.case.summary(),
            mood=self.mood,
            revision=self.revision,
            selection=next(reversed(self.selections.values()), None),
            generated_dialogue=self.generated_dialogue,
            visit="results" if self.results else "history",
            results=RESULTS[self.case.id]["report"] if self.results else None,
            results_available=self.case.id in RESULTS,
            opening=Reply(text=opening_text(self.case, self.mood), expression="concerned"),
            history=list(self.history),
        )


class SessionStore:
    """Single-process demo store. Each session serializes its own state changes."""

    def __init__(self):
        self.sessions: dict[UUID, Session] = {}
        self.lock = Lock()

    def start(self, case: Case, mood: str = "calm", *, generated_dialogue: bool = False) -> Session:
        # A patient-built case has no irritated lines, so it always arrives calm.
        if mood != "calm" and f"{case.id}:{mood}" not in LINES:
            mood = "calm"
        if case.symptom_onset or case.symptom_areas:
            history = dict(case.history)
            if case.symptom_onset:
                history["timing"] = onset_reply(case.symptom_onset, case.onset_precision, date.today(), case.symptom_onset_time)
            if case.symptom_areas:
                areas = [choice(case.symptom_areas)] if case.symptom_area_mode == "one" else case.symptom_areas
                detail = " and ".join(areas) if len(areas) <= 2 else ", ".join(areas[:-1]) + ", and " + areas[-1]
                history["location"] = f"I feel it around {detail}."
            case = case.model_copy(update={"history": history})
        session = Session(case, mood, generated_dialogue=generated_dialogue)
        with self.lock:
            self.sessions[session.id] = session
        return session

    @contextmanager
    def access(self, session_id: UUID):
        with self.lock:
            session = self.sessions.get(session_id)
        if session is None:
            raise UnknownSessionError(session_id)
        with session.lock:
            yield session
