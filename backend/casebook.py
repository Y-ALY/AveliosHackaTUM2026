from pathlib import Path

from pydantic import BaseModel, Field

from .models import Action, CaseSummary, Expression, Identifier, Maneuver, PainScore, Side


class Source(BaseModel):
    id: Identifier
    title: str
    url: str
    supports: str


class Finding(BaseModel):
    id: Identifier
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


class Case(CaseSummary):
    opening: str
    personality: str
    history: dict[str, str]
    overview: list[str]
    resting_pain: PainScore
    instructor_diagnosis: str
    simulation_note: str
    mentor_review: list[str]
    sources: list[Source]
    findings: list[Finding]

    def summary(self) -> CaseSummary:
        return CaseSummary(
            id=self.id,
            version=self.version,
            title=self.title,
            patient_name=self.patient_name,
            asset=self.asset,
        )


class Casebook:
    def __init__(self, path: Path):
        self.cases: dict[tuple[str, int], Case] = {}
        for file in sorted(path.glob("*/*.json")):
            case = Case.model_validate_json(file.read_text(encoding="utf-8"))
            key = (case.id, case.version)
            if key in self.cases:
                raise ValueError(f"Duplicate case version {key}")
            self.cases[key] = case

    def get(self, case_id: str, version: int | None = None) -> Case | None:
        if version is not None:
            return self.cases.get((case_id, version))
        return max(
            (case for case in self.cases.values() if case.id == case_id),
            key=lambda case: case.version,
            default=None,
        )
