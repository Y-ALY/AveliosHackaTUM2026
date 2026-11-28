from contextlib import contextmanager
from dataclasses import dataclass, field
from threading import Lock
from uuid import UUID, uuid4

from .casebook import Case
from .models import DialogueTurn, ExamTurn, Reply, SessionView


@dataclass
class Session:
    case: Case
    id: UUID = field(default_factory=uuid4)
    history: list[DialogueTurn | ExamTurn] = field(default_factory=list)
    lock: Lock = field(default_factory=Lock, repr=False)

    def view(self) -> SessionView:
        return SessionView(
            session_id=self.id,
            case=self.case.summary(),
            opening=Reply(text=self.case.opening, expression="concerned"),
            history=list(self.history),
        )


class SessionStore:
    """Single-process demo store. Each session serializes its own state changes."""

    def __init__(self):
        self.sessions: dict[UUID, Session] = {}
        self.lock = Lock()

    def start(self, case: Case) -> Session:
        session = Session(case)
        with self.lock:
            self.sessions[session.id] = session
        return session

    @contextmanager
    def access(self, session_id: UUID):
        with self.lock:
            session = self.sessions.get(session_id)
        if session is None:
            raise KeyError(session_id)
        with session.lock:
            yield session
