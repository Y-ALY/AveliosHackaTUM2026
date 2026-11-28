from pathlib import Path
from uuid import UUID

from fastapi import FastAPI, HTTPException

from .casebook import Casebook
from .models import CaseSummary, SessionView, StartSession
from .sessions import SessionStore

ROOT = Path(__file__).resolve().parents[1]


def create_app() -> FastAPI:
    app = FastAPI(title="Avelios Virtual Interview Patient", version="1.0.0")
    cases = Casebook(ROOT / "backend" / "cases")
    sessions = SessionStore()

    @app.get("/api/v1/cases")
    def list_cases() -> list[CaseSummary]:
        return [case.summary() for case in cases.cases.values()]

    @app.post("/api/v1/sessions", status_code=201)
    def start_session(request: StartSession) -> SessionView:
        case = cases.get(request.case_id, request.case_version)
        if case is None:
            raise HTTPException(404, "Case version not found")
        session = sessions.start(case)
        with session.lock:
            return session.view()

    @app.get("/api/v1/sessions/{session_id}")
    def get_session(session_id: UUID) -> SessionView:
        try:
            with sessions.access(session_id) as session:
                return session.view()
        except KeyError:
            raise HTTPException(404, "Session not found") from None

    @app.post("/api/v1/sessions/{session_id}/reset")
    def reset_session(session_id: UUID) -> SessionView:
        try:
            with sessions.access(session_id) as session:
                session.history.clear()
                return session.view()
        except KeyError:
            raise HTTPException(404, "Session not found") from None

    return app


app = create_app()
