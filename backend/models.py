from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, StringConstraints

Version = Annotated[int, Field(ge=1, strict=True)]
Identifier = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9-]{0,63}$")]
Point = tuple[FiniteFloat, FiniteFloat, FiniteFloat]
Action = Literal["palpation", "movement"]
Maneuver = Literal["wrist_extension", "ankle_inversion", "overhead_raise"]
Side = Literal["left", "right", "midline"]
ExamSide = Side | Literal["bilateral"]
MenuRegion = Literal["head", "chest", "abdomen", "arms", "legs"]
Vital = Literal["pulse", "blood_pressure", "oxygen", "temperature"]
Sound = Literal["heart", "lungs"]
Expression = Literal["neutral", "concerned", "wince"]
PainScore = Annotated[int, Field(ge=0, le=10)]
TrustScore = Annotated[int, Field(ge=0, le=100, strict=True)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AssetRef(Input):
    id: Identifier
    version: Version


class CaseSummary(BaseModel):
    id: Identifier
    version: Version
    title: str
    patient_name: str
    asset: AssetRef


class StartSession(Input):
    case_id: Identifier
    case_version: Version | None = None


class Utterance(Input):
    trust_score: TrustScore | None = None
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
    exam_event_id: UUID | None = None


class FactRequest(Input):
    id: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    trust_score: TrustScore


class FactDecision(BaseModel):
    text: str
    id: str | None = None
    withheld_id: str | None = None


class Palpation(Input):
    asset: AssetRef
    action: Literal["palpation"]
    point: Point
    node: Annotated[str, StringConstraints(min_length=1, max_length=64)]


class Movement(Input):
    asset: AssetRef
    action: Literal["movement"]
    point: Point
    node: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    maneuver: Maneuver


class Regional(Input):
    asset: AssetRef
    action: Literal["regional"]
    option_id: Identifier


ExamRequest = Annotated[Palpation | Movement | Regional, Field(discriminator="action")]


class ExamOption(BaseModel):
    id: Identifier
    region: MenuRegion
    label: str


class ExamOptions(BaseModel):
    options: list[ExamOption]


class Reply(BaseModel):
    text: str
    expression: Expression = "neutral"
    pain_score: PainScore | None = None


class TurnBase(BaseModel):
    sequence: int
    reply: Reply


class DialogueTurn(TurnBase):
    kind: Literal["dialogue"] = "dialogue"
    student_text: str
    facts_revealed: list[str] = Field(default_factory=list)
    trust_at_disclosure: int | None = None
    unconfirmed_topics: list[str] = Field(default_factory=list)
    exam_event_id: UUID | None = None


class ExamTurn(TurnBase):
    kind: Literal["exam"] = "exam"
    event_id: UUID
    action: str
    option_id: Identifier | None = None
    maneuver: Maneuver | None = None
    side: ExamSide
    region: str
    finding: str | None = None
    vital: Vital | None = None
    sound: Sound | None = None


class SessionView(BaseModel):
    session_id: UUID
    case: CaseSummary
    opening: Reply
    history: list[Annotated[DialogueTurn | ExamTurn, Field(discriminator="kind")]]


class DebriefView(SessionView):
    case_diagnosis: str
    expected_facts: list[str]
    facts: dict[str, str]
