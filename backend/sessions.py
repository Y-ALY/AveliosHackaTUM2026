from contextlib import contextmanager
from dataclasses import dataclass, field
from threading import Lock
from uuid import UUID, uuid4

from .casebook import Case
from .conversation import opening_text
from .exam import ExamRecord
from .models import DialogueTurn, EncounterWrite, ExamTurn, Reply, SelectionView, SessionView


class UnknownSessionError(LookupError):
    pass


@dataclass
class Session:
    case: Case
    mood: str = "calm"
    id: UUID = field(default_factory=uuid4)
    history: list[DialogueTurn | ExamTurn] = field(default_factory=list)
    exams: dict[UUID, ExamRecord] = field(default_factory=dict)
    revision: int = 1
    selections: dict[UUID, SelectionView] = field(default_factory=dict)
    writes: dict[tuple[str, UUID], tuple[EncounterWrite, DialogueTurn | ExamTurn | SelectionView]] = field(default_factory=dict)
    lock: Lock = field(default_factory=Lock, repr=False)

    def view(self) -> SessionView:
        return SessionView(
            session_id=self.id,
            case=self.case.summary(),
            mood=self.mood,
            revision=self.revision,
            selection=next(reversed(self.selections.values()), None),
            opening=Reply(text=opening_text(self.case, self.mood), expression="concerned"),
            history=list(self.history),
        )


class SessionStore:
    """Single-process demo store. Each session serializes its own state changes."""

    def __init__(self):
        self.sessions: dict[UUID, Session] = {}
        self.lock = Lock()

    def start(self, case: Case, mood: str = "calm") -> Session:
        session = Session(case, mood)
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
