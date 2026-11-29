import json
import re
import secrets
import sqlite3
from contextlib import closing
from datetime import date, datetime, time, timezone
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import Field, StringConstraints, field_validator

from .casebook import Case, Casebook
from .dialogue import SPECIFIC, TOPICS
from .evaluation_models import ChartWork, EvaluationRequest, HiddenCues, StudentEvaluation
from .evaluator import Evaluator, evidence_key, inputs
from .companions import PERSONALITIES as COMPANION_PERSONALITIES
from .models import PERSONALITY_TRUST, CompanionProfile, Identifier, Input, PainScore, PersonalityArchetype, PersonalityProfile, TrustScore, Vital
from .sessions import SessionStore, UnknownSessionError
from .symptoms import SYMPTOM_PATTERNS

ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
CaseText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]

PERSONALITY_CONFIG = json.loads(
    (Path(__file__).resolve().parents[1] / "shared" / "personality-presets.json").read_text(encoding="utf-8")
)
PERSONALITY_PRESETS = {preset["id"]: preset for preset in PERSONALITY_CONFIG["personalities"]}
DEFAULT_REASSURANCE = PERSONALITY_CONFIG["default_reassurance"]

# Model anatomy is the fallback when the selected gender does not specify a body.
MODEL_BODIES = {"wrist-fall": "female", "ankle-twist": "female", "shoulder-overhead": "male"}
ANATOMY_EXAMPLES = {
    "female": {"Uterus": "Uterine fibroids", "Ovaries": "Ovarian cyst"},
    "male": {"Prostate": "Benign prostate enlargement"},
}


class CaseDraft(Input):
    patient_name: ShortText
    nationality: ShortText | None = None
    gender: ShortText | None = None
    clinical_context: CaseText | None = None
    symptom_onset: date | None = None
    symptom_onset_time: time | None = None
    onset_precision: Literal["exact", "approximate", "unsure"] = "exact"
    symptom_pattern: Identifier | None = None
    symptom_area_ids: list[Identifier] = Field(default_factory=list)
    symptom_area_mode: Literal["all", "one"] = "all"
    age: Annotated[int, Field(ge=18, le=120)]
    title: ShortText
    template_id: Identifier
    diagnosis: CaseText
    anatomy_example: ShortText | None = None
    opening: CaseText
    hidden_cues: HiddenCues = Field(default_factory=list)
    complaint: CaseText
    style: Literal["direct", "reserved", "anxious", "talkative"] = "direct"
    personality_preset: Identifier | None = None
    personality: CaseText | None = None
    # Trust-only modifiers. Defaults to the preset's archetype (cooperative for a custom personality).
    personality_archetype: PersonalityArchetype | None = None
    starting_trust: Annotated[int, Field(ge=0, le=100)] | None = None
    companion: CompanionProfile | None = None
    reassurance_reply: CaseText | None = None
    resting_pain: PainScore
    history: dict[str, CaseText] = Field(default_factory=dict)
    disclosure_thresholds: dict[str, TrustScore] = Field(default_factory=dict)
    expected_facts: list[str]
    regional_findings: dict[Identifier, CaseText]
    measurements: dict[Vital, ShortText]

    @field_validator("history", mode="before")
    @classmethod
    def remove_blank_responses(cls, value):
        if isinstance(value, dict):
            return {key: text for key, text in value.items() if not isinstance(text, str) or text.strip()}
        return value


class Submission(ChartWork):
    student: ShortText


# Review codes avoid letters and digits that are easy to confuse when read aloud or copied (0/O, 1/I/L).
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
SCHEMA_VERSION = 3


def normalise_code(code: str) -> str:
    """'k7qm 2xpf' or 'K7QM2XPF' -> 'K7QM-2XPF'."""
    letters = re.sub(r"[^A-Z0-9]", "", code.upper())
    return f"{letters[:4]}-{letters[4:]}" if len(letters) == 8 else ""


class TeachingStore:
    """The teacher's data: authored cases, submitted consultations and feedback, in one SQLite file.

    Students have no accounts or table of their own. A student reaches their review with the consultation's
    review code (or link); only reviews the teacher has sent are shown.
    """

    def __init__(self, path: Path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        # Set the persistent journal mode before the dashboard opens its parallel readers.
        with closing(self.connect()) as db:
            db.execute("PRAGMA journal_mode=WAL")
            if db.execute("PRAGMA user_version").fetchone()[0] < SCHEMA_VERSION:
                self.migrate(db)

    def connect(self):
        return sqlite3.connect(self.path, isolation_level=None, timeout=5)

    @staticmethod
    def migrate(db):
        """Create or upgrade the schema in one place. Every step is safe to run twice."""
        db.execute("CREATE TABLE IF NOT EXISTS teaching_cases (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS submissions (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS evaluations (id TEXT NOT NULL, evidence_key TEXT NOT NULL, "
                   "data TEXT NOT NULL, triggers TEXT NOT NULL, PRIMARY KEY (id, evidence_key))")
        # Version 2: a short code per submission, so a student can open their review on any device.
        db.execute("CREATE TABLE IF NOT EXISTS review_codes (code TEXT PRIMARY KEY, session_id TEXT NOT NULL UNIQUE)")
        for (session_id,) in db.execute(
                "SELECT id FROM submissions WHERE id NOT IN (SELECT session_id FROM review_codes)").fetchall():
            TeachingStore.review_code(db, session_id)
        db.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")

    @staticmethod
    def review_code(db, session_id: str) -> str:
        """The submission's review code, created on first use."""
        row = db.execute("SELECT code FROM review_codes WHERE session_id = ?", (session_id,)).fetchone()
        while row is None:
            letters = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
            db.execute("INSERT OR IGNORE INTO review_codes VALUES (?, ?)", (f"{letters[:4]}-{letters[4:]}", session_id))
            row = db.execute("SELECT code FROM review_codes WHERE session_id = ?", (session_id,)).fetchone()
        return row[0]

    def cases(self) -> list[Case]:
        if not self.path.exists():
            return []
        with closing(self.connect()) as db:
            return [Case.model_validate_json(data) for (data,) in db.execute("SELECT data FROM teaching_cases ORDER BY rowid")]

    def case(self, case_id: str, version: int | None) -> Case | None:
        if version not in (None, 1) or not case_id.startswith("custom-") or not self.path.exists():
            return None
        with closing(self.connect()) as db:
            row = db.execute("SELECT data FROM teaching_cases WHERE id = ?", (case_id,)).fetchone()
            return Case.model_validate_json(row[0]) if row else None


def teaching_router(store: TeachingStore, casebook: Casebook, sessions: SessionStore, evaluator: Evaluator) -> APIRouter:
    router = APIRouter(prefix="/api/v1")
    topics = sorted((TOPICS.keys() | SPECIFIC.keys()) - {"chief_complaint", "identity", "nationality", "gender", "clinical_context"})

    @router.get("/teaching/builder")
    def builder():
        return {
            "templates": [casebook.get(case_id).summary() for case_id in dict.fromkeys(
                case.id for case in casebook.cases.values() if case.clinical_case_id is None
            )],
            "topics": [topic for topic in topics if topic not in {"timing", "location", "radiation"}],
            "symptom_patterns": [{"id": key, **pattern} for key, pattern in SYMPTOM_PATTERNS.items()],
            "personalities": list(PERSONALITY_PRESETS.values()),
            "companion_personalities": [
                {"id": key, "label": profile["label"], "description": profile["description"]}
                for key, profile in COMPANION_PERSONALITIES.items()
            ],
            "model_bodies": MODEL_BODIES,
            "anatomy_examples": ANATOMY_EXAMPLES,
            "exams": [{"id": option.id, "label": option.label, "region": option.region}
                      for option in casebook.procedures.values() if not option.vital],
        }

    def personality_profile(draft: CaseDraft) -> PersonalityProfile:
        archetype = draft.personality_archetype or PERSONALITY_TRUST["presets"].get(draft.personality_preset or "", "cooperative")
        profile = {"archetype": archetype}
        if draft.starting_trust is not None:
            profile["starting_trust"] = draft.starting_trust
        return PersonalityProfile.model_validate(profile)

    @router.post("/teaching/cases", status_code=201)
    def publish(draft: CaseDraft):
        preset = PERSONALITY_PRESETS.get(draft.personality_preset)
        if draft.personality_preset is not None and preset is None:
            raise HTTPException(422, "Choose a listed personality.")
        template = casebook.get(draft.template_id)
        if template is None:
            raise HTTPException(422, "Select an available 3D model.")
        if draft.anatomy_example is not None:
            body = {"woman": "female", "man": "male"}.get((draft.gender or "").casefold(), MODEL_BODIES.get(draft.template_id))
            example = ANATOMY_EXAMPLES.get(body, {}).get(draft.anatomy_example)
            if example is None or draft.diagnosis != example:
                raise HTTPException(422, "Choose an anatomy example that matches the patient's body and diagnosis.")
        if not draft.history:
            raise HTTPException(422, "Add at least one interview response.")
        if not draft.history.keys() <= set(topics):
            raise HTTPException(422, "Select supported interview topics.")
        if draft.symptom_onset and draft.symptom_onset > date.today():
            raise HTTPException(422, "Symptom onset must be today or earlier.")
        selected_areas = []
        if draft.symptom_area_ids:
            pattern = SYMPTOM_PATTERNS.get(draft.symptom_pattern)
            if not pattern or draft.diagnosis.casefold() != pattern["diagnosis"].casefold():
                raise HTTPException(422, "Choose symptom areas for the case's expected diagnosis.")
            if not set(draft.symptom_area_ids) <= pattern["areas"].keys():
                raise HTTPException(422, "Choose areas listed for the selected condition.")
            selected_areas = [pattern["areas"][key] for key in dict.fromkeys(draft.symptom_area_ids)]
        available_facts = draft.history.keys() | {"chief_complaint"}
        if draft.symptom_onset:
            available_facts.add("timing")
        if selected_areas:
            available_facts.add("location")
        if not set(draft.expected_facts) <= available_facts:
            raise HTTPException(422, "Expected facts need a patient response.")
        if any(key not in casebook.procedures or casebook.procedures[key].vital for key in draft.regional_findings):
            raise HTTPException(422, "Select supported examination options.")
        history = {"chief_complaint": draft.complaint,
                   "identity": f"I'm {draft.patient_name}. I'm {draft.age}.", **draft.history}
        if draft.nationality:
            history["nationality"] = f"My nationality is {draft.nationality}."
        if draft.gender:
            history["gender"] = f"I identify as {draft.gender}."
        if draft.clinical_context:
            history["clinical_context"] = draft.clinical_context
        if not draft.disclosure_thresholds.keys() <= history.keys() | available_facts:
            raise HTTPException(422, "Disclosure thresholds must refer to patient facts.")
        if draft.companion and draft.companion.observation:
            if draft.companion.observation.fact_id not in draft.history.keys() | {"chief_complaint"}:
                raise HTTPException(422, "Choose a case fact with a written patient response for the companion's observation.")
        case = Case(
            id=f"custom-{uuid4().hex}", version=1, title=draft.title, patient_name=draft.patient_name,
            asset=template.asset, opening=draft.opening, companion_profile=draft.companion, hidden_cues=draft.hidden_cues,
            personality=preset["personality"] if preset else (draft.personality or draft.style),
            personality_profile=personality_profile(draft),
            dialogue_style=preset["style"] if preset else draft.style,
            reassurance_reply=preset["reassurance_reply"] if preset else DEFAULT_REASSURANCE[draft.style],
            history=history,
            disclosure_thresholds=draft.disclosure_thresholds,
            overview=list(dict.fromkeys(draft.expected_facts)), resting_pain=draft.resting_pain,
            instructor_diagnosis=draft.diagnosis, simulation_note="Teacher-authored fictional case.",
            mentor_review=[], sources=[], findings=[], regional_findings=draft.regional_findings,
            symptom_onset=draft.symptom_onset, onset_precision=draft.onset_precision,
            symptom_onset_time=draft.symptom_onset_time if draft.symptom_onset and draft.onset_precision == "exact" else None,
            symptom_areas=selected_areas, symptom_area_mode=draft.symptom_area_mode,
            measurements={key: draft.measurements.get(key, "Not recorded") for key in template.measurements},
        )
        with closing(store.connect()) as db:
            db.execute("INSERT INTO teaching_cases VALUES (?, ?)", (case.id, case.model_dump_json()))
        return case.summary()

    @router.post("/sessions/{session_id}/evaluation", response_model=StudentEvaluation)
    def evaluate_session(session_id: UUID, request: EvaluationRequest):
        try:
            with sessions.access(session_id) as session:
                data = inputs(session.case, casebook, session.view().model_dump(mode="json"), request.model_dump())
                session.completed = True
                result = evaluator.generate(str(session_id), data, case_text=session.case_text)
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None
        return {field: getattr(result, field) for field in StudentEvaluation.model_fields}

    @router.post("/sessions/{session_id}/submission", status_code=201)
    def submit(session_id: UUID, submission: Submission):
        try:
            with sessions.access(session_id) as session:
                if not session.history and not any(text.strip() for text in (submission.notes, submission.plan, submission.diagnosis, submission.clinical_reasoning)):
                    raise HTTPException(422, "Add interview, examination, or written work before submitting.")
                evidence = session.view().model_dump(mode="json")
                expected = session.case.instructor_diagnosis
                work = submission.model_dump()
                key = evidence_key(inputs(session.case, casebook, evidence, work))
                record = {**work, "submitted_at": datetime.now(timezone.utc).isoformat(),
                          "session": evidence, "expected_diagnosis": expected, "evaluation_key": key}
                with closing(store.connect()) as db:
                    saved = db.execute("INSERT OR IGNORE INTO submissions VALUES (?, ?)", (str(session_id), json.dumps(record)))
                    code = store.review_code(db, str(session_id))
        except UnknownSessionError:
            raise HTTPException(404, "Session not found") from None
        return {"session_id": session_id, "already_submitted": saved.rowcount == 0, "review_code": code}

    @router.get("/teaching/submissions")
    def submissions():
        with closing(store.connect()) as db:
            rows = db.execute("SELECT s.data,e.data,e.triggers FROM submissions s LEFT JOIN evaluations e "
                              "ON e.id=s.id AND e.evidence_key=json_extract(s.data,'$.evaluation_key') ORDER BY s.rowid DESC")
            records = []
            for data, payload, triggers in rows:
                record = json.loads(data)
                record.pop("evaluation_key", None)
                labels = json.loads(triggers) if triggers else {}
                outcomes = [{**{k: cue[k] for k in ("id", "cue_type", "status", "quote")}, "trigger": labels[cue["id"]]}
                            for cue in json.loads(payload)["cues_analysis"]] if payload else []
                records.append({**record, "evaluation_status": "ready" if payload else "pending", "cue_outcomes": outcomes})
            return records

    return router
