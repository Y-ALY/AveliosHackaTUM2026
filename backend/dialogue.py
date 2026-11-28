import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping, Protocol
from uuid import UUID

from .casebook import Case
from .exam import ExamRecord
from .models import DialogueTurn, ExamTurn, FactDecision, Reply, SelectionView, Utterance

FACT_THRESHOLDS = json.loads((Path(__file__).resolve().parents[1] / "shared/fact-trust.json").read_text())

# Split on a new interrogative while keeping lists such as "work and hobbies" intact.
CLAUSE = re.compile(
    r"[?;!\n]+|(?<!\d)\.(?!\d)|(?:,|\band\b|\balso\b)\s+(?="
    r"(?:what|when|where|who|why|how|did|do|does|have|are|is|can|could|any|tell)\b)"
)
THINKING = re.compile(
    r"^(?:i (?:think|wonder|suspect|might|will|am going to|plan to)|let me|"
    r"i(?:'m| am) (?:wondering|thinking|going to)|hmm\b|okay\b|ok\b|thanks\b|thank you\b)"
)
ACKNOWLEDGEMENTS = {"hi", "hello", "hey", "sure", "right", "got it", "i see", "understood", "yes", "no"}
REFUSAL = "I'd rather leave that for later."
QUOTED_REFUSAL = re.compile(r"you said you(?:'d| would) rather leave (?:it|that) for later")
ACCEPTED_REFUSAL = re.compile(r"(?:we can|let's) leave (?:it|that) for later")
OPEN_INVITATION = re.compile(
    r"if there(?:'s| is) anything else (?:that (?:might be|is) )?bothering you,? "
    r"(?:i(?:'d| would) like to (?:know|hear) about it|let me know)"
)
HOW_PAIN_BEGAN = re.compile(
    r"(?:(?:(?:can|could) you )?tell me (?:(?:a (?:bit|little) )?more )?(?:about )?)?"
    r"how (?:did (?:the|your) pain (?:first )?(?:begin|start)|(?:the|your) pain (?:first )?(?:began|started))"
)
QUESTION_PREFACE = re.compile(
    r"^(?:hi|hello|hey|okay|ok|so|right|thanks|thank you|i see)[, ]+(?="
    r"(?:what|when|where|who|why|how|did|do|does|have|are|is|can|could|any|tell)\b)"
)
OVERVIEW = re.compile(
    r"^(?:what (?:happened|brings you (?:in|here)|is(?: the)? (?:problem|matter)|"
    r"can i do for you|(?:is|are) your symptoms)|what's (?:wrong|going on|the matter|the problem)|"
    r"(?:can|could) you tell me (?:what happened|(?:a bit )?about (?:it|your symptoms|your pain|your injury))|"
    r"tell me (?:what happened|(?:your|the) (?:story|whole story)|(?:a bit )?about (?:it|your symptoms|your pain|your injury))|"
    r"why are you (?:here|here today)|what's up|(?:chief|main) complaint|"
    r"what (?:can|could) you tell me about (?:your symptoms|your pain|your injury))(?: today| to you)?$"
)
EXAM_REFERENCE = re.compile(
    r"\b(?:"
    r"(?:just|earlier|last) (?:press(?:ed|ure)?|touch(?:ed)?|mov(?:e|ed|ement)|test(?:ed)?|examin(?:ed|ation))|"
    r"(?:press(?:ed|ing|ure)?|touch(?:ed|ing)?|mov(?:ed|ing)|test(?:ed|ing)?) (?:there|that|it|again)|"
    r"(?:you|i) (?:press(?:ed)?|touch(?:ed)?|tested|moved|prodded|pushed)|"
    r"(?:checked|measured|listened to) (?:my |your |the )?(?:pulse|blood pressure|temperature|oxygen|heart|lungs)|"
    r"(?:did|does) (?:that|this) (?:hurt|feel)|"
    r"how (?:much|bad|painful|sore) (?:was|did) (?:that|it)|"
    r"(?:the|my|your) (?:first|second|last|previous|earlier|latest|other) "
    r"(?:one|press|touch|exam|test|movement|side)|"
    r"(?:first|second|last|previous|earlier|latest) (?:press|touch|exam|test|movement)|"
    r"(?:pressing|palpation|pressure|on touch|to touch)|(?:how|did) (?:did )?(?:the )?movement feel|"
    r"(?:the|that) (?:press|touch|movement|exam)|did it hurt$"
    r")\b"
)
MEASUREMENT_OR_SOUND = re.compile(r"\b(pulse|blood pressure|temperature|oxygen|heart|lungs)\b")
RATING = re.compile(r"\b(?:how (?:much|bad|strong|severe|painful)|rate|scale|score|number|out of ten|out of 10)\b")
REST_CONTEXT = re.compile(
    r"\b(?:at rest|resting|sitting (?:still|here)|without mov\w*|right now|"
    r"arm down|do(?:ing)? nothing|keep(?:ing)? it still)\b"
)
EXAM_LOCATION = re.compile(r"\b(?:what|where|which spot)\b.*\b(?:press|touch|feel|test|move|push)")
UNCERTAIN_DIAGNOSIS = re.compile(
    r"\b(?:diagnos\w*|fractur\w*|broken|sprain\w*|tear|torn|dislocat\w*|what(?:'s| is) wrong with it)\b"
)
ANATOMICAL_ALIAS = re.compile(r"\b(?:thumb side|snuffbox|thumb base|outer ankle|ankle bone|outer shoulder)\b")
RATING_WORDS = ("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")

TOPICS = {
    "identity": r"\b(?:who are you|your name|how old|age|date of birth)\b",
    "mechanism": r"\b(?:what were you doing (?:just )?before|fall|fell|slip(?:ped)?|land(?:ed)?|mechanism|twist\w*|roll(?:ed)?|"
                 r"how (?:did (?:it|this) happen|did you (?:hurt|injure|fall|land)|it happened)|what caused)\b",
    "timing": r"\b(?:when|how long|since when|onset|start(?:ed)?|how sudden)\b",
    "location": r"\b(?:where|(?:which|what) (?:side|wrist|ankle|shoulder|part of your (?:wrist|ankle|shoulder))|"
                r"location|point to|show me where|radiat\w*|spread)\b",
    "rest": r"\b(?:rest(?:ing)?(?: pain)?|at baseline|pain at rest|at its best|sitting still|sitting here|do(?:ing)? nothing|"
            r"keeping it still|if you (?:sit|keep it) still|when (?:you(?:'re| are) )?still|without mov\w*|"
            r"how (?:bad|painful|severe|much) (?:is (?:it|the pain)|does it (?:hurt|ache))|"
            r"pain (?:rating|score|scale|level)|rate (?:the|your|it)|out of (?:ten|10)|scale of (?:one|zero|1|0)|"
            r"with (?:your|the) arm down|"
            r"describe (?:the|your) pain|what (?:does (?:it|the pain) feel like|kind of pain)|"
            r"dull|sharp|how (?:much|bad)|pain level)\b",
    "aggravation": r"\b(?:aggravat\w*|what makes (?:it|the pain) worse|what worsens|hurts more|"
                   r"when (?:does) it hurt|with (?:movement|motion|activity|use)|"
                   r"(?:when|if) you (?:move|bend|grip|walk|reach|lift|rotate|raise)|"
                   r"does (?:moving|bending|gripping|walking|reaching|lifting|raising)\b|"
                   r"movements? (?:hurt|make it worse)|worse (?:with|when|if)|overhead)\b",
    "relief": r"\b(?:relie(?:f|ves?)|better|ease(?:s)?|what (?:do you think )?helps|does (?:anything|ice|heat|rest) help|"
              r"what have you tried|what did you try|ice(?: pack)?)\b",
    "function": r"\b(?:can(?:not|'t) you (?:do|use|walk|grip|hold|lift|turn|reach|carry|dress|work|move)|"
                r"(?:can|could) you (?:do|use|walk|grip|hold|lift|turn|reach|carry|dress|work)|"
                r"function|limitations?|daily (?:life|activities)|hinder\w*|difficult\w*|trouble|"
                r"what can(?:not|'t) you do|what (?:have you had|are you having) trouble with|affect(?:ing|s)? your|"
                r"(?:put|bear|take) weight|weight.?bearing|climb stairs)\b",
    "negatives": r"\b(?:numb(?:ness)?|tingl\w*|pins and needles|weakness|fever|hit your head|"
                 r"can you (?:feel|move) your (?:fingers|toes)|black(?:ed)? out|lose consciousness|"
                 r"loss of consciousness|other (?:injuries|symptoms)|anything else hurt|"
                 r"anything else (?:bothering|wrong))\b",
    "swelling": r"\b(?:swell\w*|bruise\w*|bruising|puff\w*|skin colo[u]?r|look different)\b",
    "medications": r"\b(?:meds?|medications?|medicines?|painkillers?|paracetamol|acetaminophen|"
                   r"ibuprofen|tablets?|prescriptions?|tak(?:e|en|ing) anything|"
                   r"^(?:what(?: else)? (?:did you take|have you taken)|"
                   r"(?:was there|is there|did) anything(?: else)? (?:that )?you took) "
                   r"(?:(?:right now|today|last night) )?(?:for |(?:to |that (?:(?:may|might) have )?)?help(?:ed)? (?:with )?)"
                   r"(?:the |your )?pain)\b",
    "allergies": r"\ballerg\w*\b",
    "background": r"\b(?:have you (?:ever )?(?:had (?:this|it|that) before|hurt (?:it|that) before)|"
                  r"before (?:this|the fall)|previous (?:injur\w*|trauma)|"
                  r"(?:past|medical|health) history|health conditions?|medical problems?|"
                  r"prior (?:injur\w*|trauma)|surger\w*|operation\w*)\b",
    "social": r"\b(?:job|occupat\w*|employ\w*|where (?:do|you) (?:you )?work|"
              r"(?:do|doing) for (?:work|a living)|what do you do|\bwork\b|dominant|handed|hobb\w*|"
              r"social history|sports?|activity level|smok\w*|alcohol|drink\w*|live with)\b",
    "concern": r"\b(?:worry|worried|worries|concern\w*|hoping|hopes|what (?:do|would) you (?:want|like))\b",
    "progress": r"\b(?:since (?:the|it)|getting (?:worse|better)|chang\w*|progress\w*|"
                r"how has it|is it improving)\b",
}
TOPICS = {key: re.compile(pattern) for key, pattern in TOPICS.items()}
SPECIFIC = {
    "work_capacity": r"\b(?:can|could) you work\b",
    "substances": r"\b(?:alcohol|smok\w*|drink\w*|recreational drug\w*)\b",
    "household": r"\b(?:live with|live alone|who.+home)\b",
    "head_injury": r"\b(?:hit your head|head injury|black(?:ed)? out|consciousness)\b",
    "sensation": r"\b(?:numb(?:ness)?|tingl\w*|pins and needles|can you feel)\b",
    "fever": r"\b(?:fever|chills)\b",
    "dominance": r"\b(?:dominant|handed|which hand do you (?:write|use))\b",
    "hobbies": r"\b(?:hobb\w*|sports?|exercise)\b",
    "pain_quality": r"\b(?:describe (?:the|your) pain|what (?:does (?:it|the pain) feel like|kind of pain)|quality)\b",
    "radiation": r"\b(?:radiat\w*|spread|go anywhere else|does it travel)\b",
    "weakness": r"\b(?:weak\w*|can you move your (?:fingers|toes))\b",
}
SPECIFIC = {key: re.compile(pattern) for key, pattern in SPECIFIC.items()}


@dataclass(frozen=True)
class DialogueContext:
    case: Case
    history: tuple[DialogueTurn | ExamTurn, ...]
    exams: Mapping[UUID, ExamRecord]
    selection: SelectionView | None = None


@dataclass(frozen=True)
class DialogueResult:
    reply: Reply
    exam_event_id: UUID | None = None
    facts_revealed: tuple[str, ...] = ()
    interpreter: str = "local"
    unconfirmed_topics: tuple[str, ...] = ()


class DialogueAdapter(Protocol):
    """Produce patient dialogue from a session snapshot. Exam outcomes remain authoritative."""

    def reply(self, utterance: Utterance, context: DialogueContext) -> DialogueResult: ...


def exam_reference(text: str, explicit_id: UUID | None, context: DialogueContext) -> ExamRecord | str:
    if explicit_id:
        return context.exams.get(explicit_id) or "Which touch or movement did you mean?"
    if not context.exams:
        return "Do you mean how it feels right now? I haven't been examined yet."
    records = list(context.exams.values())
    named_side = re.search(
        r"\b(left|right)\s+(?:one|side|hand|wrist|ankle|shoulder|arm|leg|foot)\b", text,
    )
    side = named_side or re.search(r"\b(?:on|to) (?:the|my|your) (left|right)\b", text)
    region = re.search(r"\b(wrist|ankle|shoulder|forearm|upper arm|lower leg|torso|head|neck|foot|hand|chest|abdomen|arms|legs)\b", text)
    named_exam = MEASUREMENT_OR_SOUND.search(text)
    palpation = re.search(r"\b(press\w*|push\w*|touch\w*|prodd\w*|palpat\w*)\b", text.replace("blood pressure", ""))
    movement = re.search(r"\b(movement|moved|moving|bent|going overhead|overhead raise|turned in)\b", text)
    ordinal = re.search(r"\b(first|second|earlier|previous|last|latest|most recent)\b", text)
    alias_match = [
        record for record in records if record.finding
        and any(re.search(r"\b" + re.escape(alias) + r"\b", text) for alias in record.finding.reference_terms)
    ]
    candidates = [
        record for record in records
        if (not side or record.turn.side == side[1])
        and (not region or record.turn.region == region[1])
        and (not palpation or record.turn.action == "palpation")
        and (not movement or record.turn.action == "movement")
        and (not named_exam or named_exam[1].replace(" ", "_") in (record.turn.vital, record.turn.sound))
    ]
    if ANATOMICAL_ALIAS.search(text):
        candidates = [record for record in candidates if record in alias_match]
    if not candidates:
        return "Which spot or movement did you mean? I don't remember that one."
    if ordinal:
        positions = {"first": 0, "second": 1, "earlier": -2, "previous": -2}
        if ordinal[1] in {"earlier", "previous"} and len(candidates) == 1 and len(records) > 1:
            return candidates[0]
        position = positions.get(ordinal[1], -1)
        if -len(candidates) <= position < len(candidates):
            return candidates[position]
        return "Which touch or movement did you mean?"
    if side or region or named_exam or alias_match:
        if len(candidates) == 1:
            return candidates[0]
        return "Do you mean the latest one there, or an earlier one?"
    recent_exam_ids = set()
    for turn in reversed(context.history):
        if isinstance(turn, DialogueTurn):
            if not recent_exam_ids and turn.exam_event_id:
                pinned = context.exams.get(turn.exam_event_id)
                if pinned in candidates:
                    return pinned
            if recent_exam_ids:
                break
        else:
            recent_exam_ids.add(turn.event_id)
    recent = [record for record in candidates if record.turn.event_id in recent_exam_ids]
    if len(recent) == 1:
        return recent[0]
    if not recent and len(candidates) == 1:
        return candidates[0]
    return "Which one do you mean, the last touch or movement, or an earlier one?"


def describe_exam(text: str, record: ExamRecord) -> tuple[str, int | None]:
    turn = record.turn
    pain = turn.reply.pain_score
    if pain is None:
        return turn.reply.text, None
    if RATING.search(text):
        return f"About a {RATING_WORDS[pain]}." if pain else "Zero. It didn't hurt.", pain
    if EXAM_LOCATION.search(text):
        region = f"my {turn.region}" if turn.side == "midline" else f"my {turn.side} {turn.region}"
        location = f"I felt you pressing on {region}." if turn.action == "palpation" else f"That was {region} moving."
        return f"{location} {'That one hurt.' if pain else 'It felt fine.'}", pain
    if not pain:
        return "That one didn't hurt.", pain
    return f"That one hurt. About a {RATING_WORDS[pain]}.", pain


def matching_topics(clause: str) -> list[str]:
    if HOW_PAIN_BEGAN.fullmatch(clause):
        return ["mechanism"]
    specific = {key: pattern.search(clause) for key, pattern in SPECIFIC.items()}
    matched = {key: pattern.search(clause) for key, pattern in TOPICS.items()}
    for general, narrower in {
        "social": ("substances", "household", "dominance", "hobbies", "work_capacity"),
        "function": ("work_capacity",),
        "negatives": ("head_injury", "sensation", "fever", "weakness"),
        "location": ("radiation",),
        "rest": ("pain_quality",),
    }.items():
        if any(specific.get(key) for key in narrower):
            matched.pop(general, None)
    if matched.get("concern") and matched.get("social") and "work" in clause:
        matched.pop("social")
    if matched.get("progress") and not re.search(r"what.+better|makes.+better", clause):
        matched.pop("relief", None)
    # “Where do you work?” and “What helped when you iced it?” each have one intent.
    if matched.get("social") and re.search(r"\bwhere.+work\b", clause):
        matched.pop("location", None)
    if matched.get("relief") and "when" in clause and not clause.startswith("when"):
        matched.pop("timing", None)
    timing = matched.get("timing")
    if timing and timing.group() == "when" and (
        (matched.get("mechanism") and timing.start() > 0) or (matched.get("rest") and REST_CONTEXT.search(clause))
    ):
        matched.pop("timing", None)
    if matched.get("aggravation") and re.search(r"when (?:does it hurt|you (?:move|bend|grip|walk|reach|lift|raise))", clause):
        matched.pop("timing", None)
    found = [(match.start(), key) for key, match in (specific | matched).items() if match]
    return [key for _, key in sorted(found)]


def decide_fact(case: Case, fact_id: str, trust_score: int | None) -> FactDecision:
    if fact_id not in case.history:
        return FactDecision(text="Could you ask that another way?")
    if trust_score is not None and trust_score < FACT_THRESHOLDS.get(case.id, {}).get(fact_id, 0):
        return FactDecision(text=REFUSAL, withheld_id=fact_id)
    return FactDecision(text=case.history[fact_id], id=fact_id)


def patient_declined(turn: DialogueTurn | ExamTurn) -> bool:
    return isinstance(turn, DialogueTurn) and REFUSAL in turn.reply.text


SPOT_REFERENCE = re.compile(r"\b(?:there|here|this spot|that spot|where (?:you|i)(?:'m| am) pointing)\b")
EXAM_INTENTS = {"exam-feeling": "", "exam-rating": "how much", "exam-location": "where did you press"}
CONTROL_INTENTS = {"overview", "selected-spot", "uncertain", "acknowledge", *EXAM_INTENTS}
AFFECTED_REGION = {
    "wrist-fall": ("right", "wrist"),
    "ankle-twist": ("left", "ankle"),
    "shoulder-overhead": ("right", "shoulder"),
}
NO_SPOT_EXAM = "I can't tell you how that spot feels when pressed until you examine it."


def applicable_spot_history(context: DialogueContext) -> bool:
    selection = context.selection
    return bool(selection and (selection.side, selection.region) == AFFECTED_REGION.get(context.case.id))


def valid_intents(utterance: Utterance, context: DialogueContext) -> bool:
    return all(
        (intent.topic.replace("-", "_") in {*TOPICS, *SPECIFIC} or intent.topic in CONTROL_INTENTS)
        and (intent.exam_event_id is None or (
            intent.topic in EXAM_INTENTS and intent.exam_event_id in context.exams
        ))
        for intent in utterance.intents or []
    )


class LocalDialogueAdapter:
    def reply(self, utterance: Utterance, context: DialogueContext) -> DialogueResult:
        text = utterance.text.lower().replace("’", "'")
        text = re.sub(r"\bhow'd\b", "how did", text)
        text = re.sub(r"\b(?:please|um|uh)\b[, ]*", "", text)
        text = re.sub(r"[^\S\n]+", " ", text).strip()
        clauses = [clause.strip(" ,:") for clause in CLAUSE.split(text) if clause.strip(" ,:")]
        replies: list[str] = []
        revealed: list[str] = []
        unconfirmed: list[str] = []

        def reveal(topics: list[str]) -> None:
            for key in topics:
                decision = decide_fact(context.case, key, utterance.trust_score)
                replies.append(decision.text)
                if decision.id is None:
                    unconfirmed.append(key)
                else:
                    revealed.append(decision.id)

        def spot() -> None:
            if applicable_spot_history(context):
                reveal(["location"])
            replies.append(NO_SPOT_EXAM if context.selection else "Which spot do you mean?")

        scores: list[int] = []
        referenced: set[UUID] = set()

        def recall(clause: str, event_id: UUID | None) -> None:
            reference = exam_reference(clause, event_id, context)
            if isinstance(reference, str):
                replies.append(reference)
            else:
                reply, score = describe_exam(clause, reference)
                replies.append(reply)
                if score is not None:
                    scores.append(score)
                referenced.add(reference.turn.event_id)

        semantic = bool(utterance.intents and valid_intents(utterance, context))
        if semantic:
            for intent in utterance.intents or []:
                topic = intent.topic
                key = topic.replace("-", "_")
                if topic == "selected-spot" or (context.selection and topic in EXAM_INTENTS):
                    spot()
                elif topic in EXAM_INTENTS:
                    recall(EXAM_INTENTS[topic], utterance.exam_event_id or intent.exam_event_id)
                elif topic == "overview":
                    reveal(context.case.overview)
                elif key in TOPICS or key in SPECIFIC:
                    reveal([key])
                    if key == "rest" and key in revealed:
                        scores.append(context.case.resting_pain)
                elif topic != "acknowledge":
                    replies.append("Could you ask that another way?")
        for clause in ([] if semantic else clauses):
            clause = QUESTION_PREFACE.sub("", clause)
            if THINKING.match(clause) or clause in ACKNOWLEDGEMENTS or OPEN_INVITATION.fullmatch(clause):
                continue
            if QUOTED_REFUSAL.fullmatch(clause) and any(patient_declined(t) for t in reversed(context.history)):
                continue
            if ACCEPTED_REFUSAL.fullmatch(clause) and context.history and patient_declined(context.history[-1]):
                continue
            explicit_reference = utterance.exam_event_id and (
                RATING.search(clause) or EXAM_REFERENCE.search(clause) or SPOT_REFERENCE.search(clause)
            )
            ambiguous_shorthand = clause in {"how much", "how bad", "painful", "pain score", "did it hurt"}
            if context.selection and (SPOT_REFERENCE.search(clause) or EXAM_REFERENCE.search(clause) or ambiguous_shorthand):
                spot()
            elif OVERVIEW.fullmatch(clause):
                reveal(context.case.overview)
            elif (
                explicit_reference or EXAM_REFERENCE.search(clause)
                or (ambiguous_shorthand and context.exams)
            ) and not REST_CONTEXT.search(clause):
                recall(clause, utterance.exam_event_id)
            else:
                topics = ["rest"] if clause in {"pain", "painful"} else matching_topics(clause)
                if UNCERTAIN_DIAGNOSIS.search(clause):
                    unconfirmed.append("diagnosis")
                    replies.append("I don't know what it is. I just know it hurts.")
                elif topics:
                    reveal(topics)
                    if "rest" in topics and "rest" in revealed:
                        scores.append(context.case.resting_pain)
                else:
                    if "?" in utterance.text:
                        unconfirmed.append(clause)
                    replies.append("Could you ask that another way?")
        if not replies:
            replies.append("Mm-hm. I'm listening.")
        pain = scores[0] if scores and len(set(scores)) == 1 else None
        return DialogueResult(
            Reply(text=" ".join(dict.fromkeys(replies)), pain_score=pain),
            next(iter(referenced)) if len(referenced) == 1 else None,
            tuple(dict.fromkeys(revealed)),
            "semantic" if semantic else "local",
            tuple(dict.fromkeys(unconfirmed)),
        )
