"""Post-consultation evaluator contract. Only the student projection leaves the teacher workflow."""
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


Text = Annotated[str, StringConstraints(min_length=1, max_length=4000, pattern=r"\S")]
CueType = Literal["clinical", "patient"]


class HiddenCue(StrictModel):
    id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    cue_type: CueType
    trigger: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    expected_follow_up: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


def validate_cues(cues: list[HiddenCue]) -> list[HiddenCue]:
    if len(cues) == 1 or len({cue.id for cue in cues}) != len(cues):
        raise ValueError("Define two to four cues with unique IDs, or leave the list empty.")
    return cues


HiddenCues = Annotated[list[HiddenCue], Field(max_length=4), AfterValidator(validate_cues)]


class CueAnalysis(StrictModel):
    id: Text
    cue_type: CueType
    quote: Text
    status: Literal["caught", "missed"]
    explanation: Text


class IceEvidence(StrictModel):
    covered: bool
    quote: Text | None

    @model_validator(mode="after")
    def check_quote(self):
        if self.covered != (self.quote is not None):
            raise ValueError("Covered ICE topics require a quote and uncovered topics require null.")
        return self


class IceCoverage(StrictModel):
    ideas: IceEvidence
    concerns: IceEvidence
    expectations: IceEvidence


class JargonFlag(StrictModel):
    term_used: Text
    transcript_index: Annotated[int, Field(ge=0)]
    plain_language_alternative: Text


class RubricItem(StrictModel):
    score: Annotated[int, Field(ge=1, le=5)]
    rationale: Text


class RubricDraft(StrictModel):
    history_taking: RubricItem
    communication_and_empathy: RubricItem
    examination: RubricItem
    clinical_reasoning: RubricItem


class TeacherFeedbackDraft(StrictModel):
    what_went_well: Annotated[list[Text], Field(min_length=1)]
    what_to_improve: Annotated[list[Text], Field(min_length=1)]

    @model_validator(mode="after")
    def fit_feedback_form(self):
        if any(len("\n".join(bullets)) > 4000 for bullets in (self.what_went_well, self.what_to_improve)):
            raise ValueError("Each feedback list must fit in the teacher's 4000-character feedback field.")
        return self


class StudentEvaluation(StrictModel):
    cues_analysis: list[CueAnalysis]
    ice_coverage: IceCoverage
    jargon_flags: list[JargonFlag]


class EvaluationPayload(StudentEvaluation):
    rubric_draft: RubricDraft
    teacher_feedback_draft: TeacherFeedbackDraft


class TranscriptRef(StrictModel):
    sequence: Annotated[int, Field(ge=0)]
    speaker: Literal["student", "patient", "companion"]


class ChartWork(StrictModel):
    notes: Annotated[str, Field(max_length=40000)]
    plan: Annotated[str, Field(max_length=40000)]
    diagnosis: Annotated[str, Field(max_length=20000)]
    clinical_reasoning: Annotated[str, Field(max_length=20000)] = ""
    transcript_refs: list[TranscriptRef] | None = None


class EvaluationRequest(ChartWork):
    transcript_refs: list[TranscriptRef]
