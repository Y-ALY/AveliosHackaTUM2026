from pathlib import Path
from uuid import UUID

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .casebook import Casebook
from .exam import ExamInputError, ExamResolver
from .models import CaseSummary, ExamRequest, ExamTurn, SessionView, StartSession
from .sessions import SessionStore

ROOT = Path(__file__).resolve().parents[1]


def create_app() -> FastAPI:
    app = FastAPI(title="Avelios Virtual Interview Patient", version="1.0.0")
    cases = Casebook(ROOT / "backend" / "cases")
    sessions = SessionStore()
    exam = ExamResolver(ROOT / "assets", ROOT / "backend" / "landmarks", cases)
    app.mount("/assets", StaticFiles(directory=ROOT / "assets"), name="assets")

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, error: RequestValidationError):
        details = [{"loc": item["loc"], "msg": item["msg"], "type": item["type"]} for item in error.errors()]
        return JSONResponse(status_code=422, content={"detail": details})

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

    @app.post("/api/v1/sessions/{session_id}/exams")
    def submit_exam(session_id: UUID, request: ExamRequest) -> ExamTurn:
        try:
            with sessions.access(session_id) as session:
                turn = exam.resolve(session.case, request, len(session.history) + 1)
                session.history.append(turn)
                return turn
        except KeyError:
            raise HTTPException(404, "Session not found") from None
        except ExamInputError as error:
            raise HTTPException(422, str(error)) from None

    return app


app = create_app()
