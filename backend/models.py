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


Mood = Literal["calm", "irritated"]


class StartSession(Input):
    case_id: Identifier
    case_version: Version | None = None
    # How the patient arrives. An irritated patient is curt and guarded until the student acknowledges the wait.
    mood: Mood = "calm"


class EncounterWrite(Input):
    revision: Version | None = None
    request_id: UUID | None = None


class Intent(Input):
    topic: Identifier
    exam_event_id: UUID | None = None


class Utterance(EncounterWrite):
    trust_score: TrustScore | None = None
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
    exam_event_id: UUID | None = None
    selection_id: UUID | None = None
    case_version: Version | None = None
    intents: Annotated[list[Intent], Field(min_length=1, max_length=6)] | None = None


class FactRequest(Input):
    id: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    trust_score: TrustScore


class FactDecision(BaseModel):
    text: str
    id: str | None = None
    withheld_id: str | None = None


class Contact(EncounterWrite):
    asset: AssetRef
    point: Point
    node: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    protocol: Literal[1, 2] = 1


class SelectionRequest(Contact):
    revision: Version
    request_id: UUID


class SelectionView(BaseModel):
    selection_id: UUID
    point: Point
    node: str
    side: Side
    region: str
    region_id: str


# How hard the student pressed. "firm" is examination pressure, where a tender spot gives its authored reaction.
# "excessive" means the student kept pressing after that reaction, so it refers to the painful press in `after`.
Pressure = Literal["light", "firm", "excessive"]


class Palpation(Contact):
    action: Literal["palpation"]
    pressure: Pressure = "firm"
    after: UUID | None = None


class Movement(Contact):
    action: Literal["movement"]
    maneuver: Maneuver


class Regional(EncounterWrite):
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
    interpreter: Literal["semantic", "local", "improvised", "generated"] = "local"
    exam_event_id: UUID | None = None
    # "results" for the visit where the student breaks the news of the imaging result.
    visit: Literal["history", "results"] = "history"


class ExamTurn(TurnBase):
    kind: Literal["exam"] = "exam"
    event_id: UUID
    action: str
    option_id: Identifier | None = None
    maneuver: Maneuver | None = None
    side: ExamSide
    region: str
    region_id: str | None = None
    finding: str | None = None
    vital: Vital | None = None
    sound: Sound | None = None
    pressure: Pressure | None = None
    # The painful press this one continued, and whether it was rough technique.
    after: UUID | None = None
    rough: bool = False


class ResultsReport(BaseModel):
    """The imaging result the student brings back. Only the student sees it; the patient never states it."""
    test: str
    finding: str
    teaching: str


class SessionView(BaseModel):
    session_id: UUID
    case: CaseSummary
    mood: Mood = "calm"
    opening: Reply
    revision: Version = 1
    selection: SelectionView | None = None
    generated_dialogue: bool = False
    visit: Literal["history", "results"] = "history"
    results: ResultsReport | None = None
    results_available: bool = False
    history: list[Annotated[DialogueTurn | ExamTurn, Field(discriminator="kind")]]


class DebriefView(SessionView):
    case_diagnosis: str
    expected_facts: list[str]
    facts: dict[str, str]
