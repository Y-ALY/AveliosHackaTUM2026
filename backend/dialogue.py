import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Mapping, Protocol
from uuid import UUID

from .casebook import Case
from .conversation import (
    ANYTHING_ELSE, APOLOGY, ASKS_FOR_QUESTIONS, CLARIFY, REALLY, calms, EXAM_ANNOUNCEMENT, GREETING_NAME, LAUGH, NOT_A_NAME, PLAN_STATEMENT, QUESTION_START,
    QUESTIONS_DONE, REGION_WORDS, SEEMS_WORRIED, SHOW_WHERE, SIDE_MENTION, TELL_MORE,
    REPEAT_REQUEST, RESPONSES, UNKNOWN_HISTORY,
    WAIT_QUESTION, LinePicker, all_lines, has_line, jargon_term, line_options, opening_text, reaction, said, small_talk,
)
from .exam import ExamRecord
from .improvise import ImproviseRequest, Turn
from .models import DialogueTurn, ExamTurn, FactDecision, Reply, SelectionView, Utterance
from .persona import persona_card

SHARED = Path(__file__).resolve().parents[1] / "shared"
FACT_THRESHOLDS = json.loads((SHARED / "fact-trust.json").read_text())
TRUST_LEVELS = json.loads((SHARED / "trust-levels.json").read_text())
WITHHELD_FACTS = set(TRUST_LEVELS["withheldFacts"])
GUARDED_MOODS = {"irritated", "wary"}
RELATED_FACTS = {
    "timing": ("mechanism", "progress"),
    "mechanism": ("timing", "function"),
    "location": ("aggravation", "radiation"),
    "aggravation": ("relief", "function"),
    "function": ("concern", "work_capacity"),
    "progress": ("relief", "function"),
}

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
# An apology or thanks for the wait, as opposed to acknowledging how the patient feels.
SORRY_OR_THANKS = re.compile(r"\b(?:sorry|apologi[sz]e|thank|patien(?:ce|t))")
REFUSAL = "I'd rather leave that for later."
REFUSALS = all_lines("refusal")
QUOTED_REFUSAL = re.compile(
    r"you said you(?:'d| would) (?:rather (?:leave (?:it|that) for later|not (?:say|go into|get into)(?: (?:it|that))?)"
    r"(?: (?:right|just) now)?|prefer not to go into (?:it|that)(?: just now)?|like to come back to (?:it|that))"
)
ACCEPTED_REFUSAL = re.compile(r"(?:we can|let's) leave (?:it|that) for later")
OPEN_INVITATION = re.compile(
    r"if there(?:'s| is) anything else (?:that (?:might be|is) )?bothering you,? "
    r"(?:i(?:'d| would) like to (?:know|hear) about it|let me know)"
)
HOW_PAIN_BEGAN = re.compile(
    r"(?:(?:(?:can|could) you )?tell me (?:(?:a (?:bit|little) )?more )?(?:about )?)?"
    r"how (?:did (?:(?:the|your) pain|it|this) (?:first )?(?:begin|start)|"
    r"(?:(?:the|your) pain|it|this) (?:first )?(?:began|started))"
)
QUESTION_PREFACE = re.compile(
    r"^(?:(?:hi|hello|hey|okay|ok|so|right|thanks|thank you|i see|and|alright|all right|great|cool|perfect)[, ]+)+(?="
    r"(?:what|when|where|who|why|how|did|do|does|have|are|is|can|could|any|tell)\b)"
)
OVERVIEW = re.compile(
    r"^(?:what(?:'s| has)? (?:brings?|brought) you (?:in|here|(?:in )?to (?:the |our )?(?:clinic|hospital|practice|surgery|"
    r"department|emergency department|a&e|er|doctor|gp))|what (?:is(?: the)? (?:problem|matter)|"
    r"can i do for you|(?:is|are) your symptoms|is your issue)|what's (?:wrong|going on|the matter|the problem|your issue)|"
    r"(?:can|could) you tell me (?:(?:a bit )?about (?:it|your symptoms|your pain|your injury))|"
    r"tell me (?:(?:your|the) (?:story|whole story)|(?:a bit )?about (?:it|your symptoms|your pain|your injury))|"
    r"why are you (?:here|here today)|how are you feeling|what's up|(?:chief|main) complaint|"
    r"what (?:can|could) you tell me about (?:your symptoms|your pain|your injury))(?: today| to you)?$"
)
WHAT_HAPPENED = re.compile(
    r"(?:(?:can|could|would) you (?:please )?)?(?:(?:tell me|describe|explain) (?:(?:a (?:bit|little) )?(?:more )?about )?)?"
    r"what (?:exactly )?happened(?: to you| to your (?:wrist|ankle|shoulder))?(?: (?:today|yesterday|exactly))?"
)
UNKNOWN_FACT = "I'm not sure about that."
BRIEF_TOPIC = re.compile(
    r"^(?:pain|painful|meds|medications?|allergies|hobbies|blood type|"
    r"past medical history|social history|sensation|numbness|swelling|fever|onset|timing|location|pain score|chief complaint|main complaint)$"
)
UNRELATED_QUESTION = re.compile(
    r"\b(?:your (?:blood type|address|phone number)|(?:blood type|family history|family medical history|"
    r"chest pain|abdominal pain|stomach pain|headache|what time is it)|"
    r"tell me a joke|how (?:to|do i)|who (?:won|invented)|what is the capital|"
    r"(?:how much|what).+\bcost|should i take|do you recommend)\b"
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
    r"(?:the|that) (?:press|touch|movement|exam)|did it hurt$|where (?:exactly )?did you feel (?:it|that)|"
    r"did (?:it|that) hurt (?:there|here)|(?:does|did) (?:it|that) hurt when i (?:press(?:ed)?|touch(?:ed)?|push(?:ed)?)"
    r")\b"
)
EXAM_SHORTHAND = {"and that", "and that one", "that one", "and this", "and this one", "what about that", "how about that",
                  "and there", "and here", "what about there", "how about there", "how about here", "what about here",
                  "does it hurt there", "does it hurt here", "does that hurt there"}
# "Is that where it hurts?" straight after a press on the sore spot.
SAME_SPOT = re.compile(r"\bis (?:that|this|it) (?:where|the (?:spot|place|bit|area)) (?:it|that|you)? ?(?:usually |normally )?(?:hurts?|is sore|aches?|feel it)\b")
# "Which one hurt more?" compares the exams done so far.
WHICH_HURT_MORE = re.compile(r"\bwhich (?:one|spot|side|press|place)? ?(?:hurt|was|felt) (?:more|most|worse|the most|more painful|sorer)\b")
MEASUREMENT_OR_SOUND = re.compile(r"\b(pulse|blood pressure|temperature|oxygen|heart|lungs)\b")
RATING = re.compile(r"\b(?:how (?:much|bad|strong|severe|painful)|rate|scale|score|number|out of ten|out of 10)\b")
REST_CONTEXT = re.compile(
    r"\b(?:at rest|resting|sitting (?:still|here)|without mov\w*|right now|"
    r"arm down|do(?:ing)? nothing|keep(?:ing)? it still)\b"
)
EXAM_LOCATION = re.compile(r"\b(?:what|where|which spot)\b.*\b(?:press|touch|feel|test|move|push)")
UNCERTAIN_DIAGNOSIS = re.compile(
    r"\b(?:diagnos\w*|(?<!previous )(?<!past )(?<!any )fractur\w*|(?<!ever )broken(?! (?:a|any) bones?)|sprain\w*|tear|torn|"
    r"dislocat\w*|what(?:'s| is) wrong with it|"
    r"what do you think (?:is going on|it is|is wrong|happened to it|caused it|(?:might|could|may) be (?:wrong|going on|the (?:problem|matter)))|"
    r"any (?:idea|ideas|thoughts) (?:about |on |as to )?what (?:it is|is going on|is wrong|(?:might|could) be (?:wrong|going on))|"
    r"what (?:might|could) (?:it|this) be)\b"
)
# Broken bones before are past history: "Have you ever broken a bone?"
PAST_FRACTURE = re.compile(r"\b(?:(?:ever|before) broken|broken (?:a|any) bones?|(?:previous|past|any) fractures?)\b")
ANATOMICAL_ALIAS = re.compile(r"\b(?:thumb side|snuffbox|thumb base|outer ankle|ankle bone|outer shoulder)\b")
RATING_WORDS = ("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")

TOPICS = {
    "identity": r"\b(?:who are you|your name|how old|age|date of birth)\b",
    "mechanism": r"\b(?:what were you doing (?:just )?before|fall|fell|slip(?:ped)?|land(?:ed)?|mechanism|twist\w*|roll(?:ed)?|"
                 r"how (?:did (?:it|this|that) happen|did you (?:hurt|injure|fall|land)|it happened)|what caused|"
                 r"what were you doing (?:when|at the time)|where were you(?: when)?|trauma|injur(?:e|ed) yourself|"
                 r"how did you (?:do|get) (?:it|this|that))\b",
    "timing": r"\b(?:when|how long|since when|onset|start(?:ed)?|how sudden)\b",
    "location": r"\b(?:where|(?:which|what) (?:side|wrist|ankle|shoulder|hand|arm|foot|leg|part of your (?:wrist|ankle|shoulder))|"
                r"(?:left|right) or (?:left|right)|"
                r"location|point to|show me where|radiat\w*|spread)\b",
    "rest": r"\b(?:rest(?:ing)?(?: pain)?|at baseline|pain at rest|at its best|sitting still|sitting here|do(?:ing)? nothing|"
            r"keeping it still|if you (?:sit|keep it) still|when (?:you(?:'re| are) )?still|without mov\w*|"
            r"how (?:bad|painful|severe|much) (?:is (?:it|the pain)|does it (?:hurt|ache))|"
            r"pain (?:rating|score|scale|level)|rate (?:the|your|it)|out of (?:ten|10)|scale of (?:one|zero|1|0)|"
            r"with (?:your|the) arm down|"
            r"(?:is it|does it) (?:still )?(?:hurt\w*|bother\w*|ach\w*|sore)(?: you)? (?:now|right now|at the moment)|"
            r"describe (?:the|your) pain|what (?:does (?:it|the pain) feel like|kind of pain)|"
            r"dull|sharp|how (?:much|bad)|pain level)\b",
    "aggravation": r"\b(?:aggravat\w*|what makes (?:it|the pain) worse|what worsens|hurts more|"
                   r"(?:does |is there )?anything (?:that )?makes? (?:it|the pain) worse|makes? (?:it|the pain) worse|"
                   r"worst (?:the pain|it) (?:has been|gets|got)|at its worst|"
                   r"(?:at|during the) night|when (?:you(?:'re| are) )?(?:lying|sleeping)|(?:lie|lying|sleep\w*) on|"
                   r"when (?:does) it hurt|with (?:movement|motion|activity|use)|"
                   r"(?:when|if) you (?:move|bend|grip|walk|reach|lift|rotate|raise)|"
                   r"does (?:moving|bending|gripping|walking|reaching|lifting|raising)\b|"
                   r"movements? (?:hurt|make it worse)|worse (?:with|when|if)|overhead)\b",
    "relief": r"\b(?:relie(?:f|ves?)|(?<!getting )(?<!gotten )(?<!got )(?<!any )(?<!been )better|ease(?:s)?|what (?:do you think )?helps|does (?:anything|ice|heat|rest) help|"
              r"what have you tried|what did you try|ice(?: pack)?)\b",
    "function": r"\b(?:can(?:not|'t) you (?:do|use|walk|grip|hold|lift|turn|reach|carry|dress|work|move)|"
                r"(?:can|could) you (?:do|use|walk|grip|hold|lift|turn|reach|carry|dress|work)|"
                r"function|limitations?|daily (?:life|activities)|hinder\w*|difficult\w*|trouble|"
                r"what can(?:not|'t) you do|what (?:have you had|are you having) trouble with|affect(?:ing|s)? your|"
                r"(?:put|bear|take) weight|weight.?bearing|climb stairs|"
                r"how (?:are|have) you (?:been )?(?:coping|managing|getting on|getting by)(?! (?:at|with) (?:work|your job))|"
                r"affect(?:ing|s|ed)? you(?! at work)\b|day to day|day-to-day|everyday (?:life|things|tasks))\b",
    "negatives": r"\b(?:numb(?:ness)?|tingl\w*|pins and needles|weakness|fever|hit your head|neck (?:pain|stiffness)|"
                 r"can you (?:feel|move) your (?:fingers|toes)|black(?:ed)? out|lose consciousness|"
                 r"loss of consciousness|other (?:injuries|symptoms)|anything else hurt|"
                 r"(?:hurt|pain|sore|ache)s? (?:anywhere|somewhere) else|(?:hurt|injure)d? anything else|any other (?:pain|areas?)|"
                 r"anything else (?:bothering|wrong))\b",
    "swelling": r"\b(?:swell\w*|swollen|bruise\w*|bruising|puff\w*|skin colo[u]?r|look different)\b",
    "medications": r"\b(?:meds?|medications?|medicines?|painkillers?|paracetamol|acetaminophen|"
                   r"ibuprofen|tablets?|prescriptions?|tak(?:e|en|ing) anything|"
                   r"^(?:what(?: else)? (?:did you take|have you taken)|"
                   r"(?:was there|is there|did) anything(?: else)? (?:that )?you took) "
                   r"(?:(?:right now|today|last night) )?(?:for |(?:to |that (?:(?:may|might) have )?)?help(?:ed)? (?:with )?)"
                   r"(?:the |your )?pain)\b",
    "allergies": r"\ballerg\w*\b",
    "background": r"\b(?:have you (?:ever )?(?:had (?:this|it|that) before|hurt (?:it|that) before)|"
                  r"(?:had|have had|ever had) (?:anything|something) like (?:this|that)(?: before)?|"
                  r"(?:has|did) (?:this|that|it|anything like (?:this|that)) (?:ever )?happen(?:ed)?(?: to you)? before|"
                  r"(?:is|was) (?:this|it) the first time|first time (?:this|it)(?: has)? happened|"
                  r"(?:problems?|issues?|trouble|injur\w*) with (?:this|that|your|the) (?:wrist|ankle|shoulder)(?: \w+)* before|"
                  r"(?:ever )?(?:hurt|injured|broken) (?:this|that|your|the) (?:wrist|ankle|shoulder) before|"
                  r"(?:other |any )?medical conditions?|"
                  r"before (?:this|the fall)|previous (?:injur\w*|trauma)|"
                  r"(?:past|medical|health) history|health conditions?|medical problems?|"
                  r"prior (?:injur\w*|trauma)|surger\w*|operation\w*|(?:other |any )?health (?:problems?|issues?)|"
                  r"(?:ever )?broken (?:a|any) bones?|(?:previous|past) fractures?|ever been in hospital)\b",
    "social": r"\b(?:job|occupat\w*|employ\w*|where (?:do|you) (?:you )?work|"
              r"(?:do|doing) for (?:work|a living)|what do you do|\bwork\b|dominant|handed|hobb\w*|"
              r"social history|sports?|activity level|smok\w*|alcohol|drink\w*|live with)\b",
    "concern": r"\b(?:worry|worried|worries|concern\w*|hoping|hopes|what (?:do|would) you (?:want|like)|"
               r"you (?:seem|look|sound) (?:a (?:bit|little) |quite |really |rather )?(?:anxious|nervous|stressed|upset|uneasy)|"
               r"how do you feel about (?:this|it|that|all (?:of )?this|everything|what(?:'s| is) happened)|"
               r"how (?:is|has) (?:this|it) (?:making you feel|affected you)|how are you feeling about (?:this|it|everything))\b",
    "progress": r"\b(?:since (?:the|it)|getting (?:worse|better)|chang\w*|progress\w*|"
                r"how has it|is it improving|improv\w*|(?:got|gotten|any|been) (?:better|worse)|settl\w* (?:down|at all))\b",
}
TOPICS = {key: re.compile(pattern) for key, pattern in TOPICS.items()}
SPECIFIC = {
    "nationality": r"\b(?:nationality|citizenship)\b",
    "gender": r"\b(?:gender(?: identity)?|how do you identify)\b",
    "clinical_context": r"\b(?:(?:relevant|reproductive) anatomy|reproductive history|pregnancy (?:possible|potential)|could you be pregnant)\b",
    "regular_medications": r"\b(?:(?:regular|daily|usual) (?:meds?|medications?|medicines?|prescriptions?)|"
                           r"(?:take|taking) (?:anything|meds?|medications?|medicines?) (?:regularly|every day))\b",
    "work_capacity": r"\b(?:(?:can|could) you (?:still )?(?:go to )?work|(?:are|were) you able to (?:go to )?work|"
                     r"(?:time|day) off work|off work|(?:manage|cope with|do) your (?:job|work|shifts?)|"
                     r"(?:getting on|getting by|managing|coping) (?:at|with) (?:work|your job)|at work with (?:this|it|that)|"
                     r"how(?:'s| is| has) work (?:going|been)|affect(?:ing|ed|s)? (?:your )?work)\b",
    "substances": r"\b(?:substance use|drinking or smoking history)\b",
    "smoking": r"\b(?:smok\w*|cigarettes?|tobacco)\b",
    "alcohol": r"\b(?:alcohol|do you drink(?: alcohol)?|alcoholic drinks?|beers?|wine)\b",
    "recreational_drugs": r"\b(?:recreational drugs?|cannabis|marijuana|street drugs?)\b",
    "household": r"\b(?:live with|live alone|who.+home|are you married|(?:do you have|have you got) (?:a |any )?"
                 r"(?:kids|children|partner|husband|wife|boyfriend|girlfriend|family)|anyone at home)\b",
    "head_injury": r"\b(?:hit your head|head injury|black(?:ed)? out|consciousness)\b",
    "sensation": r"\b(?:numb(?:ness)?|tingl\w*|pins and needles|can you feel)\b",
    "fever": r"\b(?:fever|chills)\b",
    "dominance": r"\b(?:dominant|handed|which hand do you (?:write|use))\b",
    "hobbies": r"\b(?:hobb\w*|sports?|exercise|instruments?|(?:in|play in) a band|for fun)\b",
    "pain_quality": r"\b(?:describe (?:the|your) pain|what (?:does (?:it|the pain) feel like|kind of pain)|quality|"
                    r"constant|come and go|comes and goes|on and off|(?:there )?all the time|"
                    r"what(?:'s| is) (?:the|your) pain like|how(?:'s| is) (?:the|your) pain|what(?:'s| is) it like|"
                    r"(?:sharp|dull|throbbing|burning|stabbing|aching|shooting)(?: pain| ache)? or (?:more (?:of )?)?(?:a )?"
                    r"(?:sharp|dull|throbbing|burning|stabbing|aching|shooting))\b",
    "radiation": r"\b(?:radiat\w*|spread|go anywhere else|does it travel|"
                 r"(?:go(?:es)?|shoot\w*|travel\w*|mov\w*|run\w*) (?:down|up|into) (?:your|the|my) (?:arm|leg|hand|foot|neck|back))\b",
    "weakness": r"\b(?:weak\w*|can you move your (?:fingers|toes))\b",
}
SPECIFIC = {key: re.compile(pattern) for key, pattern in SPECIFIC.items()}


@dataclass(frozen=True)
class DialogueContext:
    case: Case
    history: tuple[DialogueTurn | ExamTurn, ...]
    exams: Mapping[UUID, ExamRecord]
    selection: SelectionView | None = None
    mood: str = "calm"
    persona: tuple[str, ...] = ()
    # How the patient's personality reacts to this turn (trust only), for the generated reply to act out.
    reaction_cue: str | None = None


@dataclass(frozen=True)
class DialogueResult:
    reply: Reply
    exam_event_id: UUID | None = None
    facts_revealed: tuple[str, ...] = ()
    interpreter: str = "local"
    unconfirmed_topics: tuple[str, ...] = ()
    refused_topics: tuple[str, ...] = ()
    # A fact the patient offered without being asked, so the next answers don't pile on more.
    volunteered: str | None = None
    conduct_quote: str | None = None


class DialogueAdapter(Protocol):
    """Produce patient dialogue from a session snapshot. Exam outcomes remain authoritative."""

    def reply(self, utterance: Utterance, context: DialogueContext) -> DialogueResult: ...


def exam_reference(text: str, explicit_id: UUID | None, context: DialogueContext) -> ExamRecord | str:
    """The exam the student refers to, or the key of the patient's line asking which one."""
    if explicit_id:
        return context.exams.get(explicit_id) or "exam_which"
    if not context.exams:
        return "exam_none"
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
        return "exam_unknown"
    if ordinal:
        positions = {"first": 0, "second": 1, "earlier": -2, "previous": -2}
        if ordinal[1] in {"earlier", "previous"} and len(candidates) == 1 and len(records) > 1:
            return candidates[0]
        position = positions.get(ordinal[1], -1)
        if -len(candidates) <= position < len(candidates):
            return candidates[position]
        return "exam_which"
    if side or region or named_exam or alias_match:
        if len(candidates) == 1:
            return candidates[0]
        return "exam_latest_or_earlier"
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
    return "exam_last_or_earlier"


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
        return location, pain
    if not pain:
        return "No, that one didn't hurt.", pain
    if pain >= 6:
        return "Yeah, that really hurt.", pain
    if pain >= 3:
        return "Yeah, that hurt.", pain
    return "A little, yeah.", pain


def compare_exams(context: "DialogueContext") -> str:
    """ "Which one hurt more?" The patient names the press that hurt most, by where it was."""
    records = list(context.exams.values())
    scored = [(record.turn.reply.pain_score or 0, index, record) for index, record in enumerate(records)]
    worst = max(scored, key=lambda item: (item[0], -item[1]))
    if not worst[0]:
        return "Neither of them really hurt."
    if sum(1 for score, _, _ in scored if score == worst[0]) > 1:
        return "About the same, honestly."
    turn = worst[2].turn
    place = f"my {turn.region}" if turn.side == "midline" else f"my {turn.side} {turn.region}"
    order = ("first", "second", "third")[worst[1]] if worst[1] < 3 and len(records) <= 3 else "last" if worst[1] == len(records) - 1 else "earlier"
    how = "That one really hurt." if worst[0] >= 6 else "That one was sore." if worst[0] >= 3 else "That one was a bit tender."
    return f"The {order} one, on {place}. {how}"


def matching_topics(clause: str) -> list[str]:
    if HOW_PAIN_BEGAN.fullmatch(clause):
        return ["mechanism"]
    specific = {key: pattern.search(clause) for key, pattern in SPECIFIC.items()}
    matched = {key: pattern.search(clause) for key, pattern in TOPICS.items()}
    for general, narrower in {
        "social": ("substances", "smoking", "alcohol", "recreational_drugs", "household", "dominance", "hobbies", "work_capacity"),
        "function": ("work_capacity",),
        "medications": ("regular_medications",),
        "negatives": ("head_injury", "sensation", "fever", "weakness"),
        "location": ("radiation", "dominance"),
        "rest": ("pain_quality",),
    }.items():
        if any(specific.get(key) for key in narrower):
            matched.pop(general, None)
    # "How much alcohol…" or "How much paracetamol…" asks for an amount, not a pain rating.
    rest = matched.get("rest")
    if rest and rest.group() == "how much" and not re.search(r"\b(?:pain\w*|hurt\w*|ach\w*|sore)\b", clause):
        matched.pop("rest", None)
    # "Any allergies to medications?" asks about allergies only.
    if matched.get("allergies") and re.search(r"allerg\w* (?:to|from) (?:any )?(?:medic|drug|tablet|painkiller|antibiotic)", clause):
        matched.pop("medications", None)
        specific["regular_medications"] = None
    # "When you fell, did you land on your hand?" sets the scene. It doesn't ask when.
    if re.match(r"(?:when|as|after) you (?:fell|slipped|landed|tripped|twisted|rolled|hurt)\b[^,]*, ", clause):
        matched.pop("timing", None)
    if specific["head_injury"] and re.search(r"\b(?:when|as) you (?:fell|slipped|landed)", clause):
        matched.pop("mechanism", None)
        matched.pop("timing", None)
    if re.search(r"\bwhat were you doing (?:when|at the time)\b", clause):
        matched.pop("timing", None)
    if re.search(r"\bwhere were you\b", clause):
        matched.pop("location", None)
    if matched.get("concern") and matched.get("social") and "work" in clause:
        matched.pop("social")
    # "How is it affecting your work?" asks about function, not the job itself.
    social = matched.get("social")
    if social and social.group() == "work" and (matched.get("function") or specific["work_capacity"]):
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
    if matched.get("location") and clause.startswith(("where ", "which ")) and not re.search(
        r"\b(?:hurt\w*|pain\w*|ache\w*|sore|feel|is it|was it|exactly|wrist|ankle|shoulder|side|spot|point)\b", clause
    ):
        matched.pop("location", None)
    timing = matched.get("timing")
    if timing and timing.group() in {"when", "how long"} and clause not in {"when", "how long", "since when"} and not re.search(
        r"\b(?:hurt\w*|pain\w*|ache\w*|sore|bother\w*|swell\w*|start\w*|begin\w*|happen\w*|fall|fell|"
        r"roll\w*|twist\w*|injur\w*|notice\w*|been like this|(?:been )?going on|have you had (?:it|this|that)|did (?:it|this) start|"
        r"was (?:that|this))\b", clause
    ):
        matched.pop("timing", None)
    if matched.get("aggravation") and re.search(r"when (?:does it hurt|you (?:move|bend|grip|walk|reach|lift|raise))", clause):
        matched.pop("timing", None)
    found = [(match.start(), key) for key, match in (specific | matched).items() if match]
    return [key for _, key in sorted(found)]


def decide_fact(case: Case, fact_id: str, trust_score: int | None, refusal: str = REFUSAL,
                gate_bonus: int = 0) -> FactDecision:
    """gate_bonus raises every trust gate, for a patient who is guarded today."""
    if fact_id not in case.history:
        return FactDecision(text=UNKNOWN_HISTORY.get(fact_id, UNKNOWN_FACT))
    gate = case.disclosure_thresholds.get(fact_id, FACT_THRESHOLDS.get(case.clinical_id, {}).get(fact_id, 0))
    if fact_id in WITHHELD_FACTS:
        gate = max(gate, TRUST_LEVELS["withdrawnBelow"])
    if trust_score is not None and gate and trust_score < gate + gate_bonus:
        return FactDecision(text=refusal, withheld_id=fact_id)
    return FactDecision(text=case.history[fact_id], id=fact_id)


def split_clauses(text: str) -> list[tuple[str, bool]]:
    """Split a turn into clauses and note which ended with a question mark."""
    clauses: list[tuple[str, bool]] = []
    start = 0
    for delimiter in CLAUSE.finditer(text):
        clauses.append((text[start:delimiter.start()], "?" in delimiter.group()))
        start = delimiter.end()
    clauses.append((text[start:], False))
    clauses = [(clause.strip(" ,:"), asked) for clause, asked in clauses if clause.strip(" ,:")]
    # "When you move it, does it hurt?" is one question: a leading when- or if-clause sets its scene.
    merged: list[tuple[str, bool]] = []
    for clause, asked in clauses:
        if merged and not merged[-1][1] and SUBORDINATE.match(merged[-1][0]) and "," not in merged[-1][0]:
            clause, asked = f"{merged.pop()[0]}, {clause}", asked
        merged.append((clause, asked))
    return merged


# Typed questions often drop apostrophes.
CONTRACTIONS = {
    "dont": "don't", "didnt": "didn't", "doesnt": "doesn't", "isnt": "isn't", "arent": "aren't", "wasnt": "wasn't",
    "werent": "weren't", "havent": "haven't", "hasnt": "hasn't", "cant": "can't", "couldnt": "couldn't",
    "shouldnt": "shouldn't", "wouldnt": "wouldn't", "youre": "you're", "youve": "you've", "youll": "you'll",
    "im": "i'm", "ive": "i've", "whats": "what's", "wheres": "where's", "hows": "how's", "thats": "that's",
    "theres": "there's",
    "wehre": "where", "whre": "where", "wher": "where", "waht": "what", "hwat": "what", "wat": "what", "hwo": "how",
    "teh": "the", "yuo": "you", "yoru": "your", "ur": "your", "u": "you", "pls": "", "plz": "",
}
CONTRACTION = re.compile(r"\b(" + "|".join(CONTRACTIONS) + r")\b")


def normalize_dialogue(text: str) -> str:
    text = text.lower().replace("’", "'")
    text = re.sub(r"\bhow'd\b", "how did", text)
    text = CONTRACTION.sub(lambda word: CONTRACTIONS[word[1]], text)
    text = re.sub(r"\b(?:please|um|uh)\b[, ]*", "", text)
    return re.sub(r"[^\S\n]+", " ", text).strip()


def is_open_invitation(text: str) -> bool:
    clauses = split_clauses(normalize_dialogue(text))
    if len(clauses) != 1:
        return False
    clause = QUESTION_PREFACE.sub("", clauses[0][0])
    return bool(ANYTHING_ELSE.fullmatch(clause) or OPEN_INVITATION.fullmatch(clause))


# An unanswerable question about health or the visit gets "I don't know". Anything else puzzles the patient.
CLINICAL_WORDS = re.compile(
    r"\b(?:blood|family|mother|father|mum|mom|dad|parents?|brothers?|sisters?|grand\w*|vaccin\w*|tetanus|jabs?|shots?|"
    r"sleep\w*|eat\w*|ate|appetite|weight|diet|pregnan\w*|periods?|menstrua\w*|contracept\w*|surger\w*|operation\w*|"
    r"hospital|doctor|gp|x-?rays?|scans?|tests?|pain\w*|hurt\w*|injur\w*|symptoms?|medic\w*|tablets?|pills?|"
    r"ibuprofen|paracetamol|cost|price|insurance|condition|health|heart|lungs?|breath\w*|chest|stomach|head\w*|"
    r"bladder|bowel|urin\w*|stool|skin|rash|cough|cold|flu|covid|fever|ill|sick|time|date|day|today|yesterday)\b"
)
SUBORDINATE = re.compile(r"(?:and |so )?(?:when|if|after|before|while|as) (?:you|i|it|that|the)\b")
# A specific question the case doesn't author is answered by the broader topic that contains it.
BROADER = {
    "pain_quality": "rest", "radiation": "location", "work_capacity": "function", "head_injury": "negatives",
    "sensation": "negatives", "weakness": "negatives", "fever": "negatives",
}


def mentioned_again(lead_in: str, fact: str) -> str:
    """Join a lead-in such as "Like I said, " to an authored fact without changing its words."""
    if re.match(r"I(?:\b|')", fact):
        return lead_in + fact
    return lead_in + fact[:1].lower() + fact[1:]


SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[A-Z])")
ASKS_AGE = re.compile(r"\b(?:how old|age|date of birth|birthday|born)\b")
ASKS_NAME = re.compile(r"\b(?:name|who are you|introduce)\b")
# The order a patient tells their story in when asked to go on: what happened, then when, where, what it's like.
NARRATIVE = ("mechanism", "timing", "location", "pain_quality", "aggravation", "function", "swelling", "relief", "progress")


CONTENT_WORD = re.compile(r"[a-z]{5,}")


def echoes(addition: str, reply: str) -> bool:
    """Whether a volunteered fact would repeat the reply's own words ("holding it still helps" twice)."""
    return len(set(CONTENT_WORD.findall(addition.lower())) & set(CONTENT_WORD.findall(reply.lower()))) >= 2


AFFECTED_PARTS = {"wrist-fall": {"wrist", "hand", "fist", "thumb"}, "ankle-twist": {"ankle", "foot"},
                  "shoulder-overhead": {"shoulder", "arm"}}
BODY_PART = re.compile(r"\b(wrist|hand|fist|thumb|ankle|foot|shoulder|arm)s?\b")


def moves_elsewhere(case_id: str, clause: str) -> bool:
    """Whether a movement the student asks for uses a part that isn't the sore one."""
    parts = {match[1] for match in BODY_PART.finditer(clause)}
    affected = AFFECTED_PARTS.get(case_id)
    return bool(parts and affected and not parts & affected)


def smooth(parts: list[str]) -> list[str]:
    """Join reply pieces the way people talk: no "Yeah, a little. Yeah, like I said" twice over."""
    for index in range(1, len(parts)):
        opener = re.match(r"(Yeah|Okay|Oh|Well|Sure),? (?=[A-Za-z])", parts[index])
        if opener and re.search(rf"\b{opener[1]}\b", parts[index - 1], re.IGNORECASE):
            rest = parts[index][opener.end():]
            parts[index] = rest[:1].upper() + rest[1:] if not rest.startswith("I ") else rest
    return parts


def first_sentence(text: str) -> str:
    return SENTENCE_END.split(text, maxsplit=1)[0]


def identity_part(text: str, clause: str) -> str:
    """Only what was asked: a name for "What's your name?", an age for "How old are you?"."""
    sentences = SENTENCE_END.split(text)
    if len(sentences) < 2:
        return text
    age = ASKS_AGE.search(clause)
    name = ASKS_NAME.search(clause)
    if age and not name:
        return " ".join(sentences[1:])
    if name and not age:
        return sentences[0]
    return text


def first_aside(case: Case, fact_id: str, known: set[str]) -> str | None:
    """A personality aside for a newly revealed fact, once the facts it refers to are already out."""
    return next((aside.text for aside in case.asides.get(fact_id, []) if set(aside.after) <= known), None)


def volunteer_fact(context: DialogueContext, revealed: list[str], trust_score: int) -> FactDecision | None:
    known = set(revealed)
    for turn in context.history:
        if isinstance(turn, DialogueTurn):
            known.update(turn.facts_revealed)
    for anchor in revealed:
        for candidate in RELATED_FACTS.get(anchor, ()):
            if candidate not in known:
                fact = decide_fact(context.case, candidate, trust_score)
                if fact.id and fact.text.casefold() not in opening_text(context.case, context.mood).casefold():
                    return fact
    return None


def patient_declined(turn: DialogueTurn | ExamTurn) -> bool:
    return isinstance(turn, DialogueTurn) and any(said(line, turn.reply.text) for line in REFUSALS)


SPOT_REFERENCE = re.compile(r"\b(?:there|here|this spot|that spot|where (?:you|i)(?:'m| am) pointing)\b")
EXAM_INTENTS = {"exam-feeling": "", "exam-rating": "how much", "exam-location": "where did you press"}
CONTROL_INTENTS = {"overview", "diagnosis-unknown", "selected-spot", "uncertain", *RESPONSES, *EXAM_INTENTS}
AFFECTED_REGION = {
    "wrist-fall": ("right", "wrist"),
    "ankle-twist": ("left", "ankle"),
    "shoulder-overhead": ("right", "shoulder"),
}


def applicable_spot_history(context: DialogueContext) -> bool:
    selection = context.selection
    return bool(selection and (selection.side, selection.region) == AFFECTED_REGION.get(context.case.clinical_id))


def valid_intents(utterance: Utterance, context: DialogueContext) -> bool:
    return all(
        (intent.topic.replace("-", "_") in {*TOPICS, *SPECIFIC} or intent.topic in CONTROL_INTENTS)
        and (intent.exam_event_id is None or (
            intent.topic in EXAM_INTENTS and intent.exam_event_id in context.exams
        ))
        for intent in utterance.intents or []
    )


DIRECT_INSULT = re.compile(
    r"(?:^|[.!?;\n])\s*(?:please\s+)?(?P<quote>"
    r"you(?:\s+are|['’]re)\s+(?:(?:such|so|really)\s+)?(?:(?:a|an)\s+)?(?:fucking\s+)?"
    r"(?:idiot|stupid(?:\s+idiot)?|moron|dumb(?:ass)?|asshole|bitch|prick|dickhead|retard|piece\s+of\s+shit)|"
    r"you\s+(?:idiot|moron|dumbass|asshole)|shut(?:\s+the\s+fuck)?\s+up|fuck\s+(?:you|off)|go\s+fuck\s+yourself)"
    r"(?!\s*,\s*(?:she|he|they|someone|the \w+)\s+(?:said|asked|yelled|shouted)\b)"
    r"(?=\s*(?:[.!;\n,]|$)|\s+and\s+(?:you(?:\s|['’])|shut\b|fuck\b|go\b))",
    re.IGNORECASE,
)
PRESSURE_DEMAND = re.compile(
    r"(?:^|[.!?;,\n]|\b(?:you said no|you refused)\s+but)\s*(?P<quote>(?:just tell me|you (?:have to|must) tell me|"
    r"tell me(?: [^.!?;\n]+)? anyway|answer (?:it|me|that(?: question)?|the question)(?: anyway)?)"
    r"\b[^.!?;\n]*)",
    re.IGNORECASE,
)
BARE_DEMAND = re.compile(
    r"(?:(?:just tell me|you (?:have to|must) tell me)(?: (?:it|that))?|tell me(?: (?:it|that))? anyway|"
    r"answer (?:it|me|that(?: question)?|the question)(?: anyway)?)",
    re.IGNORECASE,
)
REFUSAL_CALLBACK = re.compile(
    r"\byou (?:said no|refused|said you (?:wouldn['’]t|won['’]t|don['’]t want to))\b",
    re.IGNORECASE,
)
RESPECT_REPAIR = re.compile(
    r"^(?:(?:i['’]m|i am) sorry(?: for (?:what i said|insulting you|calling you that))?"
    r"|i shouldn['’]t have (?:said that|called you that|spoken to you like that))\s*(?:[.!]|$)",
    re.IGNORECASE,
)
PRIVACY_REPAIR = re.compile(
    r"^(?:(?:we can|let['’]s) (?:leave|skip|drop) (?:it|that(?: topic)?|the topic|[^.!?;\n]+)"
    r"|you don['’]t have to (?:answer|tell me)(?: that)?)\s*(?:[.!]|$)",
    re.IGNORECASE,
)
COMMUNICATION_LINES = {
    "respect": ("Please speak to me respectfully.",
                "If you speak to me that way again, I may end this consultation."),
    "privacy": ("I don't want to discuss that topic. Please respect my decision.",
                "If you keep pressing me about that topic, I may end this consultation."),
}
COMMUNICATION_REPAIR = "Thank you. We can continue."
COMMUNICATION_CLOSING = "I'm ending this consultation now."
QUOTED_SPEECH = re.compile(r'"[^"]*"|“[^”]*”|‘[^’]*’|(?<!\w)\'[^\n]+?\'(?!\w)')


def communication_evidence(text: str) -> str:
    """Blank out quoted speech while keeping spans aligned with the student's words."""
    return QUOTED_SPEECH.sub(lambda match: " " * len(match[0]), text)


class LocalDialogueAdapter:
    def __init__(self, improviser: Callable[[ImproviseRequest], str | None] | None = None):
        # Optional: an OpenAI-compatible model answers in character where the authored patient can't place a
        # question (backend/improvise.py). Without one, the authored puzzled reply is used.
        self.improviser = improviser

    def reply(self, utterance: Utterance, context: DialogueContext) -> DialogueResult:
        text = normalize_dialogue(utterance.text)
        split = split_clauses(text)
        clauses = [clause for clause, _ in split]
        asked = {clause for clause, question_mark in split if question_mark}
        replies: list[str] = []
        revealed: list[str] = []
        unconfirmed: list[str] = []
        refused: list[str] = []
        earlier = [turn for turn in context.history if isinstance(turn, DialogueTurn)]
        prior = [opening_text(context.case, context.mood), *(turn.reply.text for turn in earlier)]
        stated = {fact for turn in earlier for fact in turn.facts_revealed}
        # An irritated patient stays curt and guarded until the student apologises for the wait or
        # acknowledges the frustration. From then on they answer as on a calm day.
        # A wary returning patient (last visit went badly) is guarded the same way until the student acknowledges it.
        irritated = context.mood in GUARDED_MOODS
        calmed = irritated and any(calms(context.mood, turn.student_text) for turn in earlier)
        calming = irritated and not calmed and calms(context.mood, text)
        mood_pick = LinePicker(context.case.id, prior, context.mood)
        pick = mood_pick if irritated and not calmed else LinePicker(context.case.id, prior)
        if calming:
            replies.append(mood_pick("softened"))
            pick = LinePicker(context.case.id, prior)
        guarded = irritated and not calmed and not calming
        gate_bonus = 10 if guarded else 0

        # Authored lines a persona model may replace, with the clause each one answers.
        improvisable: list[tuple[str, str]] = []

        def not_understood(clause: str) -> str:
            """A question the patient can't answer: what a word means, "I don't know", or a puzzled look."""
            term = jargon_term(clause)
            if term:
                # Echo the word as the student wrote it ("NSAIDs", not "nsaids").
                original = re.search(re.escape(term).replace(r"\ ", r"[\s-]+"), utterance.text, re.IGNORECASE)
                return pick("jargon", original[0] if original else term)
            if CLINICAL_WORDS.search(clause):
                return pick("unknown")
            line = pick("confused")
            improvisable.append((line, clause))
            return line

        def conversation_reply(topic: str) -> str:
            # A teacher-built case may author its own reply to reassurance and empathy.
            if topic in {"reassurance", "empathy"} and context.case.reassurance_reply:
                return context.case.reassurance_reply
            return pick(topic)

        def reveal(topics: list[str], clause: str = "") -> None:
            # "Can you show me where?" gets the patient pointing, not "Like I said".
            pointing = bool(SHOW_WHERE.search(clause))
            for key in topics:
                if key not in context.case.history and BROADER.get(key) in context.case.history:
                    key = BROADER[key]
                decision = decide_fact(context.case, key, utterance.trust_score, pick("refusal"), gate_bonus)
                if decision.id is None:
                    replies.append(decision.text)
                    unconfirmed.append(key)
                    if decision.withheld_id:
                        refused.append(decision.withheld_id)
                    continue
                text = identity_part(decision.text, clause) if decision.id == "identity" else decision.text
                # The age after a name, or the name after an age, is new even though the fact was touched before.
                repeat = decision.id in stated and (decision.id != "identity" or any(said(text, reply) for reply in prior))
                if pointing and decision.id == "location":
                    replies.append(f"{pick('show_where')} {text}")
                elif repeat:
                    # Said again, people say less: the gist after one "Like I said" per reply.
                    leads = line_options(context.case.id, "repeat_lead")
                    repeated = any(said(lead, reply) for reply in replies for lead in leads)
                    gist = first_sentence(text)
                    replies.append(gist if repeated else mentioned_again(pick("repeat_lead"), gist))
                elif decision.id not in revealed:
                    # Personality asides are for a patient at ease, not one still fuming about the wait.
                    aside = None if guarded else first_aside(context.case, decision.id, stated | set(revealed))
                    replies.append(f"{text} {aside}" if aside else text)
                revealed.append(decision.id)

        def elaborate() -> None:
            """ "Tell me more", "Go on": the patient carries on with the next part of their story."""
            known = stated | set(revealed)
            for key in NARRATIVE:
                if key in context.case.history and key not in known:
                    # A fact the patient isn't ready to share is skipped, not refused: they just tell the rest.
                    if decide_fact(context.case, key, utterance.trust_score, gate_bonus=gate_bonus).id:
                        reveal([key])
                        return
            replies.append(pick("nothing_more"))

        offered = None

        def invited(clause: str) -> None:
            """An open "anything else?" lets a patient who trusts the student raise their main worry."""
            nonlocal offered
            if offered:
                return
            known = stated | set(revealed)
            candidates = ("concern",)
            candid = not guarded and persona_card(context.case).get("volunteer") == "candid"
            if candid and not re.search(r"\b(?:concerns?|worr\w*|your mind)\b", clause):
                candidates += NARRATIVE
            for key in candidates:
                if key not in context.case.history or key in known:
                    continue
                decision = decide_fact(context.case, key, utterance.trust_score, gate_bonus=gate_bonus)
                if decision.id:
                    if candid:
                        offered = key
                        replies.append(pick("volunteer_lead"))
                    reveal([key])
                    return
                if key == "concern" and len(candidates) == 1:
                    unconfirmed.append(key)
            replies.append(pick("nothing_else"))

        def spot(clause: str) -> None:
            if not context.selection:
                replies.append(pick("spot_which"))
            elif EXAM_REFERENCE.search(clause) or re.search(r"\b(?:press|touch)\w*\b", clause):
                replies.append(pick("spot_not_pressed"))
            elif context.case.dialogue_style:
                reveal(["location"])
            elif not applicable_spot_history(context):
                replies.append(pick("spot_no"))
            elif clause.startswith(("where", "which spot")):
                reveal(["location"])
            else:
                replies.append(pick("spot_yes"))

        scores: list[int] = []
        referenced: set[UUID] = set()

        def recall(clause: str, event_id: UUID | None) -> None:
            reference = exam_reference(clause, event_id, context)
            if isinstance(reference, str):
                replies.append(pick(reference))
            else:
                reply, score = describe_exam(clause, reference)
                replies.append(reply)
                if score is not None:
                    scores.append(score)
                referenced.add(reference.turn.event_id)

        asked = {QUESTION_PREFACE.sub("", clause) for clause in asked}
        clauses = [QUESTION_PREFACE.sub("", clause) for clause in clauses]
        question_like = [
            clause for clause in clauses
            if not (THINKING.match(clause) or clause in ACKNOWLEDGEMENTS or OPEN_INVITATION.fullmatch(clause))
            and (QUESTION_START.match(clause) or BRIEF_TOPIC.fullmatch(clause) or clause in asked
                 or clause in {"how much", "how bad", "did it hurt"} or (context.exams and clause in EXAM_SHORTHAND))
            and not (small_talk(clause) or UNRELATED_QUESTION.search(clause))
        ]
        # "If there's anything else bothering you, let me know." on its own is an open invitation too.
        invitation_only = not question_like and any(OPEN_INVITATION.fullmatch(clause) for clause in clauses)

        def locally_resolved(clause: str) -> bool:
            return bool(OVERVIEW.fullmatch(clause) or WHAT_HAPPENED.fullmatch(clause) or ANYTHING_ELSE.fullmatch(clause)
                        or UNCERTAIN_DIAGNOSIS.search(clause) or SPECIFIC["regular_medications"].search(clause)
                        or reaction(clause) or WAIT_QUESTION.search(clause) or APOLOGY.search(clause)
                        or (jargon_term(clause) and not matching_topics(clause)))

        clinical_intents = sum(
            intent.topic not in {*RESPONSES, "uncertain", "diagnosis-unknown"}
            for intent in utterance.intents or []
        )
        requested_topics = sum(max(1, len(matching_topics(clause))) for clause in question_like)
        semantic = bool(
            question_like and not any(locally_resolved(clause) for clause in question_like)
            and utterance.intents and valid_intents(utterance, context)
            and clinical_intents <= requested_topics
        )
        if semantic:
            for intent in utterance.intents or []:
                topic = intent.topic
                key = topic.replace("-", "_")
                if topic == "selected-spot" or (context.selection and topic in EXAM_INTENTS):
                    spot(text)
                elif topic in EXAM_INTENTS:
                    recall(EXAM_INTENTS[topic], utterance.exam_event_id or intent.exam_event_id)
                elif topic == "overview":
                    reveal(["chief_complaint"])
                elif key in TOPICS or key in SPECIFIC:
                    reveal([key], text)
                    if key == "rest" and key in revealed:
                        scores.append(context.case.resting_pain)
                elif topic == "diagnosis-unknown":
                    unconfirmed.append("diagnosis")
                    replies.append(pick("diagnosis"))
                elif topic in RESPONSES:
                    replies.append(conversation_reply(topic))
                    if topic == "personal":
                        improvisable.append((replies[-1], " ".join(question_like)))
                else:
                    unconfirmed.append(" / ".join(question_like))
                    replies.append(not_understood(" ".join(question_like)))
        names = context.case.patient_name.split()
        # "So it's your left wrist?" about the right one gets "No, the other one, actually." whatever else was said.
        side, region = AFFECTED_REGION.get(context.case.clinical_id, (None, None))
        sides = {mention[1] for mention in SIDE_MENTION.finditer(text)
                 if mention[2] or mention[3] in REGION_WORDS.get(region, ())}
        wrong_side = bool(side and sides and side not in sides)
        if wrong_side:
            replies.append(pick("other_side"))
        for clause in ([] if semantic else clauses):
            if wrong_side and (SIDE_MENTION.search(clause) or small_talk(clause) == "confirm"):
                continue
            # "Hi Laura" gets "It's Nora, actually." and "Good morning Mrs Smith" the full name.
            called = GREETING_NAME.match(clause)
            if called and called[2] not in NOT_A_NAME and called[2] not in {name.lower() for name in names}:
                replies.append(pick("wrong_name", context.case.patient_name if called[1] else names[0]))
            if APOLOGY.search(clause) or (context.mood == "wary" and calms("wary", clause)):
                if not calming:
                    # "Sorry about the wait" gets "That's okay"; "That must be frustrating" is empathy, not an apology.
                    replies.append(pick("apology") if SORRY_OR_THANKS.search(clause) or context.mood == "wary"
                                   else pick("empathy"))
                continue
            # Odd, personal or rude remarks first, so "Would you like a sick note?" isn't taken as small talk.
            odd = reaction(clause)
            if odd:
                replies.append(pick(odd))
                continue
            conversation = small_talk(clause)
            # "I'm going to examine you now, is that okay?" The okay to the exam is the whole answer.
            if conversation == "confirm" and any(
                    EXAM_ANNOUNCEMENT.search(other) or PLAN_STATEMENT.search(other) for other in clauses if other != clause):
                continue
            if conversation == "try_movement" and moves_elsewhere(context.case.id, clause):
                replies.append(pick("unaffected_movement"))  # "Make a fist" with a sore ankle is no trouble.
                continue
            if conversation:
                replies.append(conversation_reply(conversation))
                # "Hi, I'm Alex, a medical student, how are you" said in one breath: the patient answers both.
                if conversation in {"introduction", "greeting"} and re.search(r"\bhow are you|\bhow's it going", clause):
                    replies.append(pick("wellbeing"))
                if conversation == "personal":  # "Where did you grow up?" can be answered from the persona card.
                    improvisable.append((replies[-1], clause))
                continue
            if REPEAT_REQUEST.fullmatch(clause) and (len(clauses) == 1 or not re.fullmatch(r"(?:sorry|pardon)(?: me)?", clause)):
                # The last thing worth repeating: an answer from the last couple of turns, not an "Oh, thanks".
                recent = list(reversed(context.history))[:2]
                informative = next((turn.reply.text for turn in recent
                                    if isinstance(turn, ExamTurn) or turn.facts_revealed), None)
                last = informative or next((turn.reply.text for turn in reversed(context.history)), context.case.opening)
                sure = pick("repeat_request")
                # A puzzled "Sorry, what do you mean?" is said again as it was, not as "Sure. Sorry, what do you mean?".
                puzzled = any(said(line, last) for key in ("confused", "unknown") for line in all_lines(key))
                # Said again, it drops its own "Like I said": "Sure. It happened yesterday evening."
                plain = re.sub(r"^(?:(?:Yeah|Sure|Okay|Oh),? )?(?:[Ll]ike|[Aa]s) I (?:said|mentioned),? ", "", last.removeprefix(sure + " "))
                replies.append(last if puzzled else f"{sure} {plain[:1].upper()}{plain[1:]}")
                continue
            if CLARIFY.fullmatch(clause) or REALLY.fullmatch(clause):
                # "What do you mean?" gets the last answer put plainly; "Really?" gets it stood by.
                recent = list(reversed(context.history))[:1 if REALLY.fullmatch(clause) else 3]
                last = next((turn.reply.text for turn in recent
                             if isinstance(turn, ExamTurn) or turn.facts_revealed), None)
                if last is None:
                    replies.append(pick("really" if REALLY.fullmatch(clause) else "clarify_nothing"))
                else:
                    gist = first_sentence(re.sub(r"^(?:(?:Yeah|Sure|Okay|Oh),? )?(?:[Ll]ike|[Aa]s) I (?:said|mentioned),? ", "", last))
                    lead = pick("really" if REALLY.fullmatch(clause) else "clarify")
                    replies.append(mentioned_again(lead + " ", gist) if lead.endswith(",") else f"{lead} {gist}")
                continue
            worry_told = "concern" in stated | set(revealed)
            if ASKS_FOR_QUESTIONS.fullmatch(clause) and worry_told:
                # Once the worry is out, "Any questions?" gets the question that goes with it, once.
                asked_before = any(said(line, reply) for reply in prior for line in all_lines("patient_question"))
                if not asked_before:
                    replies.append(pick("patient_question"))
                    continue
            if (ANYTHING_ELSE.fullmatch(clause) and worry_told and re.search(r"\b(?:worr\w*|concern\w*)", clause)
                    and not re.search(r"\b(?:else|other|more)\b", clause)):
                # "Is there anything you're worried about?" after the worry is out: the patient says it again.
                reveal(["concern"], clause)
                continue
            if TELL_MORE.fullmatch(clause):
                elaborate()
                continue
            if SEEMS_WORRIED.fullmatch(clause):
                replies.append(pick("seem_worried"))
                if not guarded:  # Still fed up, the patient says so and leaves it there.
                    reveal(["concern"], clause)
                continue
            if QUESTIONS_DONE.fullmatch(clause):
                replies.append(pick("questions_done"))
                continue
            if ANYTHING_ELSE.fullmatch(clause) or (invitation_only and OPEN_INVITATION.fullmatch(clause)):
                invited(clause)
                continue
            if EXAM_ANNOUNCEMENT.search(clause) and (clause not in question_like or re.search(
                    r"(?:is that|if that's|if that is|that) (?:ok|okay|alright|all right|fine)(?: with you)?$", clause)):
                replies.append(pick("exam_announce"))
                continue
            if PLAN_STATEMENT.search(clause) and clause not in question_like:
                replies.append(pick("plan_heard"))
                continue
            if WAIT_QUESTION.search(clause):
                replies.append(mood_pick("wait"))
                continue
            if LAUGH.fullmatch(clause):
                replies.append(pick("laugh"))
                continue
            if THINKING.match(clause) or clause in ACKNOWLEDGEMENTS or OPEN_INVITATION.fullmatch(clause):
                continue
            if QUOTED_REFUSAL.fullmatch(clause) and any(patient_declined(t) for t in reversed(context.history)):
                continue
            if ACCEPTED_REFUSAL.fullmatch(clause) and context.history and patient_declined(context.history[-1]):
                continue
            if clause not in question_like:
                if UNRELATED_QUESTION.search(clause) or (len(clauses) == 1 and "?" in utterance.text):
                    unconfirmed.append(clause)
                    replies.append(not_understood(clause))
                continue
            explicit_reference = utterance.exam_event_id and (
                RATING.search(clause) or EXAM_REFERENCE.search(clause) or SPOT_REFERENCE.search(clause)
            )
            ambiguous_shorthand = clause in {"how much", "how bad", "painful", "pain score", "did it hurt"} | EXAM_SHORTHAND
            last_exam = next(iter(reversed(context.exams.values())), None)
            if (SAME_SPOT.search(clause) and last_exam and last_exam.turn.reply.pain_score
                    and any(isinstance(turn, ExamTurn) for turn in context.history[-4:])):
                replies.append(pick("same_spot"))  # "Is that where it usually hurts?" right after pressing on it.
            elif WHICH_HURT_MORE.search(clause) and len(context.exams) >= 2:
                replies.append(compare_exams(context))
            elif UNCERTAIN_DIAGNOSIS.search(clause) and not PAST_FRACTURE.search(clause):
                unconfirmed.append("diagnosis")
                replies.append(pick("diagnosis"))
            elif context.selection and (SPOT_REFERENCE.search(clause) or EXAM_REFERENCE.search(clause) or ambiguous_shorthand):
                spot(clause)
            elif WHAT_HAPPENED.fullmatch(clause):
                reveal(["mechanism"])
            elif OVERVIEW.fullmatch(clause):
                reveal(["chief_complaint"])
            elif (
                explicit_reference or EXAM_REFERENCE.search(clause)
                or (ambiguous_shorthand and context.exams)
            ) and not REST_CONTEXT.search(clause):
                recall(clause, utterance.exam_event_id)
            else:
                topics = ["rest"] if clause in {"pain", "painful"} else matching_topics(clause)
                if topics:
                    reveal(topics, clause)
                    if "rest" in topics and "rest" in revealed:
                        scores.append(context.case.resting_pain)
                elif side in sides and SIDE_MENTION.search(clause):
                    replies.append(pick("side_yes"))
                else:
                    unconfirmed.append(clause)
                    replies.append(not_understood(clause))
        # Still irritated: after a few answers the patient asks how much longer this will take.
        answered_before = sum(bool(turn.facts_revealed) for turn in earlier)
        if guarded and context.mood == "irritated" and revealed and answered_before in {2, 5}:
            replies.append(pick("nag"))
        if not replies:
            replies.append(pick("acknowledge"))
        interpreter = "semantic" if semantic else "local"
        if self.improviser and improvisable:
            fallback = {line for line, _ in improvisable}
            improvised = self.improviser(ImproviseRequest(
                case=context.case, mood=context.mood if guarded else "calm",
                known_facts=frozenset(stated | set(revealed)),
                history=tuple(Turn(turn.student_text, turn.reply.text) for turn in earlier),
                utterance=utterance.text, targets=tuple(dict.fromkeys(clause for _, clause in improvisable)),
                other_replies=tuple(dict.fromkeys(reply for reply in replies if reply not in fallback)),
            ))
            if improvised:
                first = improvisable[0][0]
                replies = [improvised if reply == first else reply for reply in replies
                           if reply not in fallback or reply == first]
                interpreter = "improvised"
        trust = utterance.trust_score
        if (not offered and not guarded and trust is not None and trust >= TRUST_LEVELS["volunteersAt"]
                and revealed and not unconfirmed and not referenced):
            volunteered = volunteer_fact(context, revealed, trust)
            # Offering something unasked now and then, not on every answer, and never what was just said.
            just_volunteered = any(isinstance(turn, DialogueTurn) and turn.volunteered_fact for turn in earlier[-2:])
            if volunteered and volunteered.id and not just_volunteered and not echoes(volunteered.text, " ".join(replies)):
                # The next part of the story ("what happened" → "when") just carries on; anything else gets a lead-in.
                continues = volunteered.id in NARRATIVE and any(key in NARRATIVE for key in revealed)
                replies.append(volunteered.text if continues else f"{pick('volunteer_lead')} {volunteered.text}")
                revealed.append(volunteered.id)
                offered = volunteered.id
        pain = scores[0] if scores and len(set(scores)) == 1 else None
        reply_text = " ".join(smooth(list(dict.fromkeys(replies))))
        style_prefix = {"reserved": "Well… ", "anxious": "Let me think… ", "talkative": "Let me tell you. "}
        if revealed and trust is not None and trust < TRUST_LEVELS["withdrawnBelow"]:
            # Said once, the patient's curtness shows in short answers rather than the same words every time.
            if not any(turn.reply.text.startswith("I'll keep it brief.") for turn in earlier[-2:]):
                reply_text = "I'll keep it brief. " + reply_text
        elif revealed and context.case.dialogue_style in style_prefix:
            reply_text = style_prefix[context.case.dialogue_style] + reply_text
        return DialogueResult(
            Reply(text=reply_text, pain_score=pain),
            next(iter(referenced)) if len(referenced) == 1 else None,
            tuple(dict.fromkeys(revealed)),
            interpreter,
            tuple(dict.fromkeys(unconfirmed)),
            tuple(dict.fromkeys(refused)),
            volunteered=offered,
        )
