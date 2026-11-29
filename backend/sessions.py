import json
from pathlib import Path
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date
from random import choice
from threading import Lock
from typing import Callable, Literal
from uuid import UUID, uuid4

from .casebook import Case
from .companions import OPEN_INVITATION, PERSONALITIES, addressed
from .conversation import LINES, opening_text
from .results_visit import RESULTS, ResultsState
from .dialogue import (
    BARE_DEMAND, BROADER, COMMUNICATION_CLOSING, COMMUNICATION_LINES, COMMUNICATION_REPAIR, DIRECT_INSULT,
    PRESSURE_DEMAND, PRIVACY_REPAIR, REFUSAL_CALLBACK, RESPECT_REPAIR, communication_evidence, matching_topics,
)
from .exam import ExamRecord
from .models import (
    Companion, CompanionLine, CommunicationIncident, DialogueSource, DialogueTurn, EncounterWrite, ExamTurn, Reply, SelectionView,
    SessionView, Utterance, Withdrawal,
)
from .persona import speaking_style
from .symptoms import onset_reply
from .personality import summary as personality_summary


class UnknownSessionError(LookupError):
    pass


COMPANIONS = {key: value for key, value in json.loads(
    (Path(__file__).resolve().parents[1] / "shared" / "companions.json").read_text(encoding="utf-8")).items()
    if not key.startswith("_")}


@dataclass
class Session:
    case: Case
    mood: str = "calm"
    dialogue: DialogueSource = field(default_factory=DialogueSource)
    persona: tuple[str, ...] = ()
    id: UUID = field(default_factory=uuid4)
    history: list[DialogueTurn | ExamTurn] = field(default_factory=list)
    exams: dict[UUID, ExamRecord] = field(default_factory=dict)
    revision: int = 1
    selections: dict[UUID, SelectionView] = field(default_factory=dict)
    writes: dict[tuple[str, UUID], tuple[EncounterWrite, DialogueTurn | ExamTurn | SelectionView]] = field(default_factory=dict)
    withdrawal: Withdrawal | None = None
    completed: bool = False
    case_text: bool = False
    withdrawal_outcome: bool | None = None
    delivered_dialogue: set[int] = field(default_factory=set)
    refusals: dict[int, tuple[str, ...]] = field(default_factory=dict)
    repaired_at: dict[str, int] = field(default_factory=dict)
    companion: Companion | None = None
    companion_said: set[str] = field(default_factory=set)
    lock: Lock = field(default_factory=Lock, repr=False)
    # The results visit, once the student has come back with the imaging result.
    results: ResultsState | None = None

    def companion_addressed(self, question: str) -> bool:
        return self.companion is not None and addressed(question, self.companion.name)

    def companion_speaks(self, question: str, withheld: tuple[str, ...],
                         revealed: tuple[str, ...]) -> CompanionLine | None:
        guest = self.companion
        if guest is None:
            return None
        profile = self.case.companion_profile
        if profile:
            observation = profile.observation
            personality = profile.personality
            lines = {observation.fact_id: observation.text} if observation else {}
        else:
            built_in = COMPANIONS[self.case.id]
            personality, lines = built_in["personality"], built_in["lines"]

        invited = self.companion_addressed(question)
        if invited:
            topics = matching_topics(question.lower())
            candidates = topics or tuple(lines)[:1]
        elif personality == "forthright" and OPEN_INVITATION.search(question):
            candidates = (*withheld, *tuple(lines)[:1])
        else:
            candidates = withheld if personality != "quiet" else ()
        for fact_id in candidates:
            if fact_id in lines and fact_id in self.case.history and fact_id not in self.companion_said and fact_id not in revealed:
                self.companion_said.add(fact_id)
                return CompanionLine(name=guest.name, relation=guest.relation, text=lines[fact_id], fact_id=fact_id)
        if invited:
            return CompanionLine(name=guest.name, relation=guest.relation, text=PERSONALITIES[personality]["reply"])
        return None

    def communication_reply(
        self, utterance: Utterance, draw: Callable[[], bool],
    ) -> tuple[str | None, CommunicationIncident | None, int | None]:
        history = [turn for turn in self.history if isinstance(turn, DialogueTurn)]
        if utterance.delivered_sequences is None:
            # Older text clients display each returned reply before sending their next turn.
            self.delivered_dialogue.update(turn.sequence for turn in history)
        else:
            reported = set(utterance.delivered_sequences)
            self.delivered_dialogue.update(turn.sequence for turn in history if turn.sequence in reported)

        warnings: dict[str, DialogueTurn] = {}
        for turn in history:
            incident = turn.communication_incident
            if (incident and incident.warning_level < 3 and turn.sequence in self.delivered_dialogue
                and turn.sequence > self.repaired_at.get(incident.boundary, 0)):
                previous = warnings.get(incident.boundary)
                if previous is None or incident.warning_level >= previous.communication_incident.warning_level:
                    warnings[incident.boundary] = turn

        delivered = [turn for turn in history if turn.sequence in self.delivered_dialogue]
        refused: set[str] = set()
        for turn in delivered:
            refused.update(self.refusals.get(turn.sequence, ()))
            refused.difference_update(turn.facts_revealed)
        latest = delivered[-1] if delivered else None
        nearby = set(self.refusals.get(latest.sequence, ())) if latest else set()
        if latest and latest.communication_incident and latest.communication_incident.reason == "pressure":
            nearby.add(latest.communication_incident.boundary)
        if history and history[-1] != latest:
            pending = history[-1].communication_incident
            nearby &= {pending.boundary} if pending and pending.reason == "pressure" else set()

        text = communication_evidence(utterance.text)
        insult = DIRECT_INSULT.search(text)
        demand = PRESSURE_DEMAND.search(text)
        callback = REFUSAL_CALLBACK.search(text)
        privacy_repair = PRIVACY_REPAIR.match(text)
        topic = None
        if demand:
            quote = demand["quote"].strip()
            named = {
                key if key in self.case.history else BROADER.get(key, key)
                for key in matching_topics(quote.lower())
            }
            possible = named & refused
            if not named and BARE_DEMAND.fullmatch(quote):
                possible = (nearby or refused) & refused if callback else nearby & refused
            # A named topic can refer back to an earlier refusal if the demand explicitly does so.
            if not callback and not quote.lower().endswith(" anyway"):
                possible &= nearby
            if len(possible) == 1:
                topic = next(iter(possible))

        sequence = len(self.history) + 1
        if not insult and topic is None:
            repair = None
            if RESPECT_REPAIR.match(text) and any(
                turn.communication_incident and turn.communication_incident.boundary == "respect"
                and turn.sequence > self.repaired_at.get("respect", 0) for turn in history
            ):
                repair = "respect"
            elif privacy_repair:
                active = {
                    turn.communication_incident.boundary for turn in history
                    if turn.communication_incident and turn.communication_incident.reason == "pressure"
                    and turn.sequence > self.repaired_at.get(turn.communication_incident.boundary, 0)
                }
                named = set(matching_topics(privacy_repair[0].lower()))
                candidates = (named if named else nearby or active) & active
                if len(candidates) == 1:
                    repair = next(iter(candidates))
            if repair is None:
                return None, None, None
            self.repaired_at[repair] = sequence
            return COMMUNICATION_REPAIR, None, None

        reason: Literal["insult", "pressure"] = "insult" if insult else "pressure"
        boundary = topic if topic is not None and not insult else "respect"
        prior = warnings.get(boundary)
        related = prior.sequence if prior else next(
            (turn.sequence for turn in reversed(delivered) if boundary in self.refusals.get(turn.sequence, ())), None,
        )
        level = 1 if prior is None else prior.communication_incident.warning_level + 1
        evidence = insult if insult else demand
        start, end = evidence.span("quote")
        incident = CommunicationIncident(
            reason=reason, quote=utterance.text[start:start + len(text[start:end].rstrip())],
            boundary=boundary, warning_level=level,
        )
        first, final = COMMUNICATION_LINES["respect" if insult else "privacy"]
        if level == 3 and self.withdrawal_outcome is None:
            self.withdrawal_outcome = draw()
            if self.withdrawal_outcome:
                self.withdrawal = Withdrawal(sequence=sequence, closing_line=COMMUNICATION_CLOSING)
                return COMMUNICATION_CLOSING, incident, related
        return (final if level == 2 else first), incident, related

    def view(self) -> SessionView:
        return SessionView(
            session_id=self.id,
            case_text=self.case_text,
            case=self.case.summary(),
            mood=self.mood,
            revision=self.revision,
            selection=next(reversed(self.selections.values()), None),
            generated_dialogue=self.dialogue.mode == "generated",
            dialogue=self.dialogue,
            visit="results" if self.results else "history",
            results=RESULTS[self.case.id]["report"] if self.results else None,
            results_available=self.case.id in RESULTS,
            opening=Reply(text=opening_text(self.case, self.mood), expression="concerned"),
            history=list(self.history),
            withdrawal=self.withdrawal,
            companion=self.companion,
            personality=personality_summary(self.case.personality_profile),
        )


class SessionStore:
    """Single-process demo store. Each session serializes its own state changes."""

    def __init__(self):
        self.sessions: dict[UUID, Session] = {}
        self.lock = Lock()

    def start(self, case: Case, mood: str = "calm", dialogue: DialogueSource | None = None,
              companion: bool | None = None, case_text: bool = False) -> Session:
        # A patient-built case has no irritated lines, so it arrives calm; follow-up moods have default lines.
        if mood != "calm" and f"{case.id}:{mood}" not in LINES and f"default:{mood}" not in LINES:
            mood = "calm"
        if case.symptom_onset or case.symptom_areas:
            history = dict(case.history)
            overrides = dict(case.patient_history)
            if case.symptom_onset:
                history["timing"] = onset_reply(case.symptom_onset, case.onset_precision, date.today(), case.symptom_onset_time)
                overrides.pop("timing", None)
            if case.symptom_areas:
                areas = [choice(case.symptom_areas)] if case.symptom_area_mode == "one" else case.symptom_areas
                detail = " and ".join(areas) if len(areas) <= 2 else ", ".join(areas[:-1]) + ", and " + areas[-1]
                history["location"] = f"I feel it around {detail}."
                overrides.pop("location", None)
            case = case.model_copy(update={"history": history, "patient_history": overrides})
        guest = None
        profile = case.companion_profile
        if profile and companion is not False:
            intro = PERSONALITIES[profile.personality]["intro"].format(name=profile.name)
            guest = Companion(name=profile.name, relation=profile.relation, intro=intro)
        elif companion and case.id in COMPANIONS:
            guest = Companion.model_validate(COMPANIONS[case.id])
        session = Session(case, mood, dialogue=DialogueSource() if case_text else dialogue or DialogueSource(),
                          case_text=case_text, persona=speaking_style(case), companion=guest)
        with self.lock:
            self.sessions[session.id] = session
        return session

    @contextmanager
    def access(self, session_id: UUID):
        with self.lock:
            session = self.sessions.get(session_id)
        if session is None:
            raise UnknownSessionError(session_id)
        with session.lock:
            yield session
