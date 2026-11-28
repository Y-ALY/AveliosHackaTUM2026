import logging
import os
from pathlib import Path
from time import perf_counter
from types import MappingProxyType
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .casebook import Casebook
from .conversation import APOLOGY
from .dialogue import DialogueAdapter, DialogueContext, LocalDialogueAdapter, decide_fact
from .dialogue_provider import ChatProvider
from .generated_dialogue import CASE_VERSION, DialogueRejected, DialogueUnavailable, GeneratedDialogue
from .improvise import PatientImproviser
from .exam import ExamInputError, ExamResolver, stable_region_id
from .results_visit import ResultsVisit
from .models import (CaseSummary, DebriefView, DialogueTurn, EncounterWrite, ExamOptions, ExamRequest, ExamTurn, FactDecision,
                     FactRequest, SelectionRequest, SelectionView, SessionView, StartSession, Utterance)
from .sessions import Session, SessionStore, UnknownSessionError
from .teaching import TeachingStore, teaching_router
from .teaching_review import review_router

ROOT = Path(__file__).resolve().parents[1]
logger = logging.getLogger("uvicorn.error").getChild("avelios")
DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000"


def previous_write(session: Session, operation: str, request: EncounterWrite):
    if request.revision is not None and request.revision != session.revision:
        raise HTTPException(409, "Encounter changed. Refresh the session.")
    if request.request_id is None:
        return None
    record = session.writes.get((operation, request.request_id))
    if record is None:
        return None
    original, result = record
    if original != request:
        raise HTTPException(409, "Request ID was already used with a different payload")
    return result


def exam_mood(session: Session) -> str:
    """An irritated patient stays curt during the exam until the student has apologised for the wait."""
    calmed = any(isinstance(turn, DialogueTurn) and APOLOGY.search(turn.student_text.lower().replace("’", "'"))
                 for turn in session.history)
    return "calm" if calmed else session.mood


def record_write(session: Session, operation: str, request: EncounterWrite, result):
    if request.request_id is not None:
        session.writes[(operation, request.request_id)] = (request, result)
    return result


def create_app(dialogue_adapter: DialogueAdapter | None = None, teaching_path: Path | None = None) -> FastAPI:
    app = FastAPI(title="Avelios Virtual Interview Patient", version="1.0.0")
    cases = Casebook(ROOT / "backend" / "cases")
    sessions = SessionStore()
    teaching = TeachingStore(teaching_path or Path(os.getenv("AVELIOS_TEACHING_DB", str(ROOT / "logs" / "teaching.sqlite3"))))
    app.include_router(teaching_router(teaching, cases, sessions))
    app.include_router(review_router(teaching, cases))
    authored = dialogue_adapter if dialogue_adapter is not None else LocalDialogueAdapter(PatientImproviser.from_env())
    provider = ChatProvider.from_env()
    generated = (GeneratedDialogue(provider, timeout=float(os.getenv("PATIENT_DIALOGUE_TIMEOUT", "90")))
                 if dialogue_adapter is None and provider.kind != "authored" else None)
    results = ResultsVisit()
    exam = ExamResolver(ROOT / "assets", ROOT / "backend" / "landmarks", cases)
    app.mount("/assets", StaticFiles(directory=ROOT / "assets"), name="assets")

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[origin.strip() for origin in os.getenv("AVELIOS_CORS_ORIGINS", DEFAULT_ORIGINS).split(",") if origin.strip()],
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
        expose_headers=["Server-Timing", "X-Patient-Dialogue-Error"],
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
        built_in = [cases.get(case_id).summary() for case_id in dict.fromkeys(key[0] for key in cases.cases)]
        return built_in + [case.summary() for case in teaching.cases()]

    @app.get("/api/v1/dialogue-health")
    def dialogue_health():
        return {"case_id": CASE_VERSION[0], "case_version": CASE_VERSION[1],
                "provider": provider.kind, "model": provider.model if generated else None,
                "status": ("ready" if provider.ready() else "unavailable") if generated else "authored"}

    @app.post("/api/v1/sessions", status_code=201)
    def start_session(request: StartSession) -> SessionView:
        case = cases.get(request.case_id, request.case_version) or teaching.case(request.case_id, request.case_version)
        if case is None:
            raise HTTPException(404, "Case version not found")
        session = sessions.start(case, request.mood, generated_dialogue=generated is not None and
                                 (case.id, case.version) == CASE_VERSION)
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
        try:
            with sessions.access(session_id) as session:
                view, case = session.view(), session.case
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None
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
                session.selections.clear()
                session.writes.clear()
                session.revision += 1
                return session.view()
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

    @app.post("/api/v1/sessions/{session_id}/selections")
    def select_spot(session_id: UUID, request: SelectionRequest) -> SelectionView:
        try:
            with sessions.access(session_id) as session:
                previous = previous_write(session, "selection", request)
                if previous is not None:
                    return previous
                side, region = exam.contact(session.case, request)
                selection = SelectionView(selection_id=uuid4(), point=request.point, node=request.node,
                                          side=side, region=region, region_id=stable_region_id(side, region))
                session.selections[selection.selection_id] = selection
                return record_write(session, "selection", request, selection)
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None
        except ExamInputError as error:
            raise HTTPException(422, str(error)) from None

    @app.post("/api/v1/sessions/{session_id}/exams")
    def submit_exam(session_id: UUID, request: ExamRequest) -> ExamTurn:
        try:
            with sessions.access(session_id) as session:
                previous = previous_write(session, "exam", request)
                if previous is not None:
                    return previous
                record = exam.resolve(session.case, request, len(session.history) + 1, session.exams, exam_mood(session))
                session.exams[record.turn.event_id] = record
                session.history.append(record.turn)
                return record_write(session, "exam", request, record.turn)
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
                previous = previous_write(session, "dialogue", request)
                if previous is not None:
                    return previous
                if request.revision is not None and (request.case_version is None or request.request_id is None):
                    raise HTTPException(422, "Versioned questions require the case version and request ID")
                if request.case_version is not None and request.case_version != session.case.version:
                    raise HTTPException(409, "Case version changed")
                if request.selection_id and request.exam_event_id:
                    raise HTTPException(422, "Choose either a selected spot or an exam event")
                selection = session.selections.get(request.selection_id)
                if request.selection_id and selection is None:
                    raise HTTPException(422, "Selected spot is unavailable in this encounter")
                if request.revision is not None and request.exam_event_id and request.exam_event_id not in session.exams:
                    raise HTTPException(422, "Exam event is unavailable in this encounter")
                if session.results is not None:
                    # The results visit: the student is breaking the news, so the patient reacts to it.
                    sequence = len(session.history) + 1
                    reply = results.reply(session.case.id, session.mood, session.results, request.text, sequence)
                    turn = DialogueTurn(sequence=sequence, student_text=request.text, reply=reply, visit="results")
                    session.history.append(turn)
                    return record_write(session, "dialogue", request, turn)
                context = DialogueContext(
                    session.case, tuple(session.history), MappingProxyType(session.exams), selection, session.mood,
                )
                adapter = generated if session.generated_dialogue else authored
                utterance = request
                if request.trust_score is None and (request.revision is not None or adapter is generated):
                    utterance = request.model_copy(update={"trust_score": 50})
                result = adapter.reply(utterance, context)
                turn = DialogueTurn(
                    sequence=len(session.history) + 1, student_text=request.text,
                    reply=result.reply, exam_event_id=result.exam_event_id,
                    facts_revealed=list(result.facts_revealed), interpreter=result.interpreter,
                    trust_at_disclosure=utterance.trust_score if result.facts_revealed else None,
                    unconfirmed_topics=list(result.unconfirmed_topics),
                )
                session.history.append(turn)
                return record_write(session, "dialogue", request, turn)
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None
        except DialogueUnavailable:
            raise HTTPException(503, "Patient dialogue is unavailable. Check the model and try your question again.",
                                headers={"X-Patient-Dialogue-Error": "1"}) from None
        except DialogueRejected:
            raise HTTPException(502, "The patient reply could not be verified. Try your question again.",
                                headers={"X-Patient-Dialogue-Error": "1"}) from None

    @app.post("/api/v1/sessions/{session_id}/results")
    def start_results(session_id: UUID) -> SessionView:
        """The imaging result is back: the next questions are the conversation in which the student breaks the news."""
        try:
            with sessions.access(session_id) as session:
                if not results.available(session.case.id):
                    raise HTTPException(404, "This case has no result to give")
                if session.results is None:
                    session.results = results.start(len(session.history))
                return session.view()
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

    @app.get("/api/v1/sessions/{session_id}/results-review")
    def results_review(session_id: UUID):
        try:
            with sessions.access(session_id) as session:
                if session.results is None:
                    raise HTTPException(404, "The results visit has not started")
                return results.review(session.case.id, session.results)
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

    return app


app = create_app()
