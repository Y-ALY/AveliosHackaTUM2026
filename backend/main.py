import logging
import os
from dataclasses import replace
from pathlib import Path
from random import random
from threading import Lock
from time import perf_counter
from types import MappingProxyType
from typing import Callable
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from fastapi import BackgroundTasks, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .casebook import Casebook
from .conversation import APOLOGY
from .counseling import assess_counseling, counseling_reply
from .dialogue import DialogueAdapter, DialogueContext, DialogueResult, LocalDialogueAdapter, decide_fact
from .personality import evaluate_exam, evaluate_utterance
from .dialogue_provider import ChatProvider, InvalidOutput, ProviderUnavailable, TextProvider
from .generated_dialogue import DialogueUnavailable, GeneratedDialogue
from .improvise import PatientImproviser
from .exam import ExamInputError, ExamResolver, stable_region_id
from .results_visit import ResultsVisit
from .evaluator import Evaluator
from .models import (CaseSummary, DebriefView, DialogueSource, DialogueTurn, EncounterWrite, ExamOptions, ExamRequest, ExamTurn,
                     FactDecision, FactRequest, Reply, SelectionRequest, SelectionView, SessionView, StartSession, Utterance,
                     UtteranceResult)
from .sessions import Session, SessionStore, UnknownSessionError
from .teaching import TeachingStore, teaching_router
from .teaching_review import review_router

ROOT = Path(__file__).resolve().parents[1]
logger = logging.getLogger("uvicorn.error").getChild("avelios")
DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000"


def require_patient_contact(session: Session):
    if session.completed:
        raise HTTPException(409, "The consultation is complete.")
    if session.withdrawal:
        raise HTTPException(409, "The patient has ended the consultation.")


def previous_write(session: Session, operation: str, request: EncounterWrite):
    record = session.writes.get((operation, request.request_id)) if request.request_id else None
    if record is None:
        require_patient_contact(session)
    if request.revision is not None and request.revision != session.revision:
        raise HTTPException(409, "Encounter changed. Refresh the session.")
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


def create_app(
    dialogue_adapter: DialogueAdapter | None = None, teaching_path: Path | None = None,
    withdrawal_draw: Callable[[], bool] | None = None, *, text_provider: TextProvider | None = None,
) -> FastAPI:
    app = FastAPI(title="Avelios Virtual Interview Patient", version="1.0.0")
    cases = Casebook(ROOT / "backend" / "cases")
    sessions = SessionStore()
    draw = withdrawal_draw if withdrawal_draw is not None else lambda: random() < 0.1
    teaching = TeachingStore(teaching_path or Path(os.getenv("AVELIOS_TEACHING_DB", str(ROOT / "logs" / "teaching.sqlite3"))))
    presentation = os.getenv("PRESENTATION_MODE") == "openai"
    improviser = None if presentation or dialogue_adapter is not None else PatientImproviser.from_env()
    authored = dialogue_adapter if dialogue_adapter is not None else LocalDialogueAdapter(improviser)
    offline = LocalDialogueAdapter()
    provider = text_provider or ChatProvider.from_env()
    evaluator = Evaluator(teaching, ChatProvider.for_evaluation(provider))
    app.include_router(teaching_router(teaching, cases, sessions, evaluator))
    app.include_router(review_router(teaching, cases, evaluator))
    direct_model = os.getenv("PATIENT_DIALOGUE_DIRECT_MODEL", "").strip()
    direct_provider = None
    if (direct_model and isinstance(provider, ChatProvider) and provider.kind == "ollama"
            and urlsplit(provider.endpoint).hostname in {"localhost", "127.0.0.1", "::1"}
            and direct_model != provider.model):
        direct_provider = replace(provider, model=direct_model)
    warm_lock = Lock()
    generated = (GeneratedDialogue(provider, timeout=float(os.getenv("PATIENT_DIALOGUE_TIMEOUT", "18" if presentation else "145")),
                                   direct_provider=direct_provider)
                 if dialogue_adapter is None and provider.kind != "authored" else None)
    results = ResultsVisit()
    dialogue = DialogueSource(mode="generated", provider=provider.kind, model=provider.model) if generated else DialogueSource()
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
    def dialogue_health(check_models: bool = True):
        loopback = {"localhost", "127.0.0.1", "::1"}
        local_providers = all(p.kind == "authored" or isinstance(p, ChatProvider) and
                              urlsplit(p.endpoint).hostname in loopback for p in (provider, evaluator.provider))
        return {**dialogue.model_dump(),
                "presentation_mode": "openai" if presentation else None,
                "bulk_evaluation_safe": not presentation and local_providers and
                                        (improviser is None or improviser.client.base_url.host in loopback),
                "evaluation_provider": evaluator.provider.kind, "evaluation_model": evaluator.provider.model,
                "status": ("unchecked" if not check_models else "ready" if provider.ready() else "unavailable")
                          if generated else "authored"}

    @app.post("/api/v1/sessions", status_code=201)
    def start_session(request: StartSession, background: BackgroundTasks) -> SessionView:
        case = cases.get(request.case_id, request.case_version) or teaching.case(request.case_id, request.case_version)
        if case is None:
            raise HTTPException(404, "Case version not found")
        session = sessions.start(case, request.mood, dialogue, companion=request.companion,
                                 case_text=request.case_text and presentation)
        if direct_provider is not None:
            prepare_dialogue(session.id, background, history=True, starting=True)
        with session.lock:
            logger.info("communication encounter started")
            return session.view()

    @app.get("/api/v1/sessions/{session_id}")
    def get_session(session_id: UUID) -> SessionView:
        try:
            with sessions.access(session_id) as session:
                return session.view()
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

    @app.post("/api/v1/sessions/{session_id}/case-text")
    def switch_to_case_text(session_id: UUID) -> SessionView:
        try:
            with sessions.access(session_id) as session:
                if not session.case_text:
                    evaluator.disable_for_submitted_encounter(str(session_id))
                session.case_text = True
                session.dialogue = DialogueSource()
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
            prepared_exams=cases.prepared_exams(case), asides=case.aside_texts(),
        )

    def prepare_dialogue(session_id: UUID, background: BackgroundTasks, *, history: bool, starting: bool = False):
        model = direct_provider if history else provider
        try:
            with sessions.access(session_id) as session:
                if (session.case_text or not generated or direct_provider is None or not isinstance(model, ChatProvider)
                        or (history and not starting and not session.exams)):
                    return {"queued": False}
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

        if not warm_lock.acquire(blocking=False):
            return {"queued": False}

        def preload():
            try:
                model.preload()
            except (ProviderUnavailable, InvalidOutput):
                logger.info("Dialogue model preload unavailable (route=%s)", "direct" if history else "primary")
            finally:
                warm_lock.release()

        background.add_task(preload)
        return {"queued": True}

    @app.post("/api/v1/sessions/{session_id}/prepare-history")
    def prepare_history(session_id: UUID, background: BackgroundTasks):
        return prepare_dialogue(session_id, background, history=True)

    @app.post("/api/v1/sessions/{session_id}/prepare-exam")
    def prepare_exam(session_id: UUID, background: BackgroundTasks):
        return prepare_dialogue(session_id, background, history=False)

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
                require_patient_contact(session)
                session.history.clear()
                session.exams.clear()
                session.selections.clear()
                session.writes.clear()
                session.withdrawal_outcome = None
                session.delivered_dialogue.clear()
                session.refusals.clear()
                session.repaired_at.clear()
                session.revision += 1
                logger.info("communication encounter started")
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
                # Personality changes trust only: an anxious patient minds being examined without warning.
                event = evaluate_exam(session.case.personality_profile, session.history)
                if event is not None:
                    record = replace(record, turn=record.turn.model_copy(update={"personality_event": event}))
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
                require_patient_contact(session)
                # A lookup approves wording. Playback records whether the student heard it.
                return decide_fact(session.case, request.id, request.trust_score)
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None

    @app.post("/api/v1/sessions/{session_id}/utterances")
    def submit_utterance(session_id: UUID, request: Utterance) -> UtteranceResult | DialogueTurn:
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
                # Personality is judged before the patient replies: it moves trust (never the grade) and gives the
                # patient a reaction to show in character.
                personality_event = evaluate_utterance(session.case.personality_profile, session.history, request.text)
                context = DialogueContext(
                    session.case, tuple(session.history), MappingProxyType(session.exams), selection, session.mood, session.persona,
                    reaction_cue=personality_event.patient_reaction_cue if personality_event else None,
                )
                adapter = generated if generated is not None and session.dialogue.mode == "generated" else authored
                if session.case_text:
                    adapter = offline
                utterance = request
                if request.trust_score is None and (request.revision is not None or adapter is generated):
                    utterance = request.model_copy(update={"trust_score": 50})
                if personality_event is not None and utterance.trust_score is not None:
                    trust = min(100, max(0, utterance.trust_score + personality_event.trust_delta))
                    utterance = utterance.model_copy(update={"trust_score": trust})
                already_eligible = session.withdrawal_outcome is not None
                # Communication boundaries are decided before the patient model is asked: a boundary or warning line
                # replaces the reply, whichever adapter (authored or generated) would otherwise answer.
                line, incident, warning_sequence = session.communication_reply(utterance, draw)
                counseling = None
                if line is not None:
                    result = DialogueResult(Reply(text=line), unconfirmed_topics=(incident.boundary,)
                                            if incident and incident.reason == "pressure" else ())
                elif session.companion_addressed(request.text):
                    result = DialogueResult(Reply(text="I'll let them answer that."))
                else:
                    response = None
                    if request.phase == "plan" and session.exams:
                        scoring_provider = None if session.case_text else direct_provider or provider
                        counseling = assess_counseling(request.text, context, scoring_provider)
                        response = counseling_reply(counseling, context)
                    result = DialogueResult(Reply(text=response)) if response else adapter.reply(utterance, context)
                # A communication boundary takes priority over either speaker's ordinary dialogue.
                companion_line = session.companion_speaks(request.text, result.refused_topics, result.facts_revealed) if line is None else None
                companion_fact = companion_line.fact_id if companion_line else None
                facts_revealed = [*result.facts_revealed, *([companion_fact] if companion_fact else [])]
                turn = DialogueTurn(
                    sequence=len(session.history) + 1, student_text=request.text, counseling=counseling,
                    reply=result.reply, exam_event_id=result.exam_event_id,
                    facts_revealed=facts_revealed, interpreter=result.interpreter,
                    trust_at_disclosure=utterance.trust_score if facts_revealed else None,
                    unconfirmed_topics=[topic for topic in result.unconfirmed_topics if topic != companion_fact],
                    communication_incident=incident, communication_warning_sequence=warning_sequence,
                    withheld_facts=list(result.refused_topics), companion_line=companion_line,
                    volunteered_fact=result.volunteered,
                    conduct_quote=result.conduct_quote,
                    personality_event=personality_event,
                )
                if result.refused_topics:
                    session.refusals[turn.sequence] = result.refused_topics
                session.history.append(turn)
                if not already_eligible and session.withdrawal_outcome is not None:
                    logger.info("communication encounter eligible withdrawal=%s", session.withdrawal_outcome)
                response = UtteranceResult(**turn.model_dump(), withdrawal=session.withdrawal) if session.withdrawal else turn
                return record_write(session, "dialogue", request, response)
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None
        except (DialogueUnavailable, ProviderUnavailable):
            raise HTTPException(503, "Patient dialogue is unavailable. Check the model and try your question again.",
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
