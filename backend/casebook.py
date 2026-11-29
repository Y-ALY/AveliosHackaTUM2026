from datetime import date, time
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, Field, TypeAdapter, model_validator

from .evaluation_models import HiddenCues
from .persona import CARDS, CLINICAL_WORDING

from .models import (
    Action, CaseSummary, CompanionIdentity, CompanionProfile, ExamOption, ExamSide, Expression, Identifier, Maneuver,
    PainScore, PersonalityProfile, PreparedExam, Reply, Side, Sound, Vital,
)


class Source(BaseModel):
    id: Identifier
    title: str
    url: str
    supports: str


class Finding(BaseModel):
    id: Identifier
    option_id: Identifier
    side: Side
    landmark: str
    action: Action
    maneuver: Maneuver | None = None
    finding: str
    pain_score: PainScore
    severity: str
    reaction_text: str
    expression: Expression
    source_ids: list[Identifier] = Field(default_factory=list)
    reference_terms: list[str] = Field(default_factory=list)
    mentor_review: bool

    def patient_reply(self) -> Reply:
        return Reply(text=self.reaction_text, expression=self.expression, pain_score=self.pain_score)


class ExamProcedure(ExamOption):
    action: str
    side: ExamSide
    site: str | None = None
    maneuver: Maneuver | None = None
    finding: str | None = None
    vital: Vital | None = None
    sound: Sound | None = None
    reply: Reply


class Aside(BaseModel):
    """A personality remark said after a fact once the facts it refers to are out. It adds no new information."""
    text: str
    after: list[str] = Field(default_factory=list)


class Case(CaseSummary):
    opening: str
    hidden_cues: HiddenCues = Field(default_factory=list)
    personality: str
    # Trust-only modifiers; never grading. Optional: cases without one use the standard trust rules.
    personality_profile: PersonalityProfile | None = None
    companion_profile: CompanionProfile | None = None
    history: dict[str, str]
    patient_history: dict[str, str] = Field(default_factory=dict)
    disclosure_thresholds: dict[str, Annotated[int, Field(ge=0, le=100)]] = Field(default_factory=dict)
    overview: list[str]
    resting_pain: PainScore
    instructor_diagnosis: str
    simulation_note: str
    mentor_review: list[str]
    sources: list[Source]
    history_source_ids: dict[str, list[Identifier]] = Field(default_factory=dict)
    findings: list[Finding]
    measurements: dict[Vital, str]
    asides: dict[str, list[Aside]] = Field(default_factory=dict)
    dialogue_style: str | None = None
    reassurance_reply: str | None = None
    symptom_onset: date | None = None
    symptom_onset_time: time | None = None
    onset_precision: Literal["exact", "approximate", "unsure"] = "exact"
    symptom_areas: list[str] = Field(default_factory=list)
    symptom_area_mode: Literal["all", "one"] = "all"
    regional_findings: dict[Identifier, str] = Field(default_factory=dict)

    @property
    def clinical_id(self) -> str:
        return self.clinical_case_id or self.id

    @model_validator(mode="after")
    def verify_references(self):
        source_ids = {source.id for source in self.sources}
        if len(source_ids) != len(self.sources) or len({item.id for item in self.findings}) != len(self.findings):
            raise ValueError("Case source and finding IDs must be unique")
        available_topics = set(self.history)
        if self.symptom_onset:
            available_topics.add("timing")
        if self.symptom_areas:
            available_topics.add("location")
        if not (set(self.overview) | self.history_source_ids.keys()) <= available_topics:
            raise ValueError("Overview and citations must refer to authored history topics")
        if self.companion_profile and self.companion_profile.observation:
            if self.companion_profile.observation.fact_id not in self.history:
                raise ValueError("A companion observation must refer to an authored history topic")
        if not self.patient_history.keys() <= self.history.keys():
            raise ValueError("Patient history overrides must refer to authored history topics")
        if not self.disclosure_thresholds.keys() <= available_topics:
            raise ValueError("Disclosure thresholds must refer to patient facts")
        asides = [aside for entries in self.asides.values() for aside in entries]
        if not (self.asides.keys() | {fact for aside in asides for fact in aside.after}) <= self.history.keys():
            raise ValueError("Asides must belong to and refer to authored history topics")
        citations = [*self.history_source_ids.values(), *(finding.source_ids for finding in self.findings)]
        if any(not set(ids) <= source_ids for ids in citations):
            raise ValueError("Case citations must refer to authored sources")
        return self

    def aside_texts(self) -> list[str]:
        """Every authored aside, once each: the debrief tags them as patient cues."""
        return list(dict.fromkeys(aside.text for entries in self.asides.values() for aside in entries))

    def summary(self) -> CaseSummary:
        return CaseSummary(
            id=self.id,
            clinical_case_id=self.clinical_case_id,
            version=self.version,
            title=self.title,
            patient_name=self.patient_name,
            asset=self.asset,
            companion=CompanionIdentity(name=self.companion_profile.name, relation=self.companion_profile.relation)
            if self.companion_profile else None,
        )


class Casebook:
    def prepared_exams(self, case: Case) -> list[PreparedExam]:
        findings = {finding.option_id: finding.finding for finding in case.findings}
        findings.update(case.regional_findings)
        return [
            PreparedExam(id=key, label=self.procedures[key].label if key in self.procedures else key.replace("-", " "),
                         finding=text)
            for key, text in findings.items()
        ]

    def __init__(self, path: Path):
        procedures = TypeAdapter(list[ExamProcedure]).validate_json((path / "exam-options.json").read_bytes())
        self.procedures = {procedure.id: procedure for procedure in procedures}
        if len(self.procedures) != len(procedures):
            raise ValueError("Exam option IDs must be unique")
        vitals = {procedure.vital for procedure in procedures if procedure.vital}
        self.cases: dict[tuple[str, int], Case] = {}
        for file in sorted(path.glob("*/*.json")):
            case = Case.model_validate_json(file.read_text(encoding="utf-8"))
            key = (case.id, case.version)
            if key in self.cases:
                raise ValueError(f"Duplicate case version {key}")
            if case.measurements.keys() != vitals:
                raise ValueError(f"Incomplete or unknown measurements for {key}")
            if len({finding.option_id for finding in case.findings}) != len(case.findings):
                raise ValueError(f"Multiple findings for one exam option in {key}")
            self.cases[key] = case
        authored_cases = tuple(self.cases.values())
        for patient_id, card in CARDS.items():
            if "clinicalCaseId" not in card:
                continue
            for base in authored_cases:
                if base.id != card["clinicalCaseId"]:
                    continue
                key = patient_id, base.version
                if key in self.cases:
                    raise ValueError(f"Duplicate case version {key}")
                wording = CLINICAL_WORDING[patient_id]
                if not wording["history"].keys() <= base.history.keys():
                    raise ValueError(f"Unknown history topic in persona wording for {key}")
                if not wording["exams"].keys() <= {finding.id for finding in base.findings}:
                    raise ValueError(f"Unknown exam finding in persona wording for {key}")
                self.cases[key] = base.model_copy(update={
                    "id": patient_id,
                    "clinical_case_id": base.id,
                    "patient_name": card["name"],
                    "opening": card["opening"],
                    "personality": card["voice"],
                    "history": {**base.history, **wording["history"]},
                    "asides": {},
                    "reassurance_reply": None,
                    "companion_profile": None,
                })

    def get(self, case_id: str, version: int | None = None) -> Case | None:
        if version is not None:
            return self.cases.get((case_id, version))
        return max(
            (case for case in self.cases.values() if case.id == case_id),
            key=lambda case: case.version,
            default=None,
        )
