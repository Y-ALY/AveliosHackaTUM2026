import logging
import os
from pathlib import Path
from time import perf_counter
from types import MappingProxyType
from uuid import UUID

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .casebook import Casebook
from .dialogue import DialogueAdapter, DialogueContext, LocalDialogueAdapter, decide_fact
from .exam import ExamInputError, ExamResolver
from .models import (
    CaseSummary, DebriefView, DialogueTurn, ExamOptions, ExamRequest, ExamTurn, FactDecision,
    FactRequest, SessionView, StartSession, Utterance,
)
from .sessions import SessionStore, UnknownSessionError

ROOT = Path(__file__).resolve().parents[1]
logger = logging.getLogger("uvicorn.error").getChild("avelios")
DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000"


def create_app(dialogue_adapter: DialogueAdapter | None = None) -> FastAPI:
    app = FastAPI(title="Avelios Virtual Interview Patient", version="1.0.0")
    cases = Casebook(ROOT / "backend" / "cases")
    sessions = SessionStore()
    dialogue = dialogue_adapter if dialogue_adapter is not None else LocalDialogueAdapter()
    exam = ExamResolver(ROOT / "assets", ROOT / "backend" / "landmarks", cases)
    app.mount("/assets", StaticFiles(directory=ROOT / "assets"), name="assets")

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[origin.strip() for origin in os.getenv("AVELIOS_CORS_ORIGINS", DEFAULT_ORIGINS).split(",") if origin.strip()],
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
        expose_headers=["Server-Timing"],
    )

    @app.middleware("http")
    async def measure_latency(request: Request, call_next):
        started = perf_counter()
        response = await call_next(request)
        if request.url.path.startswith("/api/v1/"):
            duration_ms = (perf_counter() - started) * 1000
            response.headers["Server-Timing"] = f"app;dur={duration_ms:.2f}"
            route = request.scope.get("route")
            logger.info(
                "%s %s status=%d duration_ms=%.2f", request.method,
                getattr(route, "path", "/api/v1/*"), response.status_code, duration_ms,
            )
        return response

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
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

    @app.get("/api/v1/sessions/{session_id}/debrief")
    def get_debrief(session_id: UUID) -> DebriefView:
        view = get_session(session_id)
        case = cases.cases[(view.case.id, view.case.version)]
        return DebriefView(
            **view.model_dump(), facts=case.history,
            case_diagnosis=case.instructor_diagnosis, expected_facts=case.overview,
        )

    @app.get("/api/v1/sessions/{session_id}/exam-options")
    def get_exam_options(session_id: UUID) -> ExamOptions:
        try:
            with sessions.access(session_id):
                return ExamOptions(options=list(cases.procedures.values()))
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

    @app.post("/api/v1/sessions/{session_id}/reset")
    def reset_session(session_id: UUID) -> SessionView:
        try:
            with sessions.access(session_id) as session:
                session.history.clear()
                session.exams.clear()
                return session.view()
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

    @app.post("/api/v1/sessions/{session_id}/exams")
    def submit_exam(session_id: UUID, request: ExamRequest) -> ExamTurn:
        try:
            with sessions.access(session_id) as session:
                record = exam.resolve(session.case, request, len(session.history) + 1)
                session.exams[record.turn.event_id] = record
                session.history.append(record.turn)
                return record.turn
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None
        except ExamInputError as error:
            raise HTTPException(422, str(error)) from None

    @app.post("/api/v1/sessions/{session_id}/facts", response_model_exclude_none=True)
    def lookup_fact(session_id: UUID, request: FactRequest) -> FactDecision:
        try:
            with sessions.access(session_id) as session:
                # A lookup approves wording. Playback records whether the student heard it.
                return decide_fact(session.case, request.id, request.trust_score)
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

    @app.post("/api/v1/sessions/{session_id}/utterances")
    def submit_utterance(session_id: UUID, request: Utterance) -> DialogueTurn:
        try:
            with sessions.access(session_id) as session:
                context = DialogueContext(
                    session.case, tuple(session.history), MappingProxyType(session.exams),
                )
                result = dialogue.reply(request, context)
                turn = DialogueTurn(
                    sequence=len(session.history) + 1, student_text=request.text,
                    reply=result.reply, exam_event_id=result.exam_event_id,
                    trust_at_disclosure=request.trust_score if result.facts_revealed else None,
                    facts_revealed=list(result.facts_revealed), unconfirmed_topics=list(result.unconfirmed_topics),
                )
                session.history.append(turn)
                return turn
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

    return app


app = create_app()
