"""Short patient responses that don't disclose any of the case history."""

import json
import re
from pathlib import Path
from typing import Iterable

LINES = json.loads((Path(__file__).resolve().parents[1] / "shared/patient-lines.json").read_text(encoding="utf-8"))

SMALL_TALK = {
    # A greeting with a self-introduction gets a reply to the introduction, so it is matched first.
    "introduction": r"(?:(?:hi|hello|hey|good (?:morning|afternoon|evening))(?: there| [a-z]+)?,? )?"
                    r"(?:my name(?: is|'s) .+|"
                    r"i(?:'m| am) (?:dr|doctor|the (?:student|doctor)|one of the (?:students|doctors)|"
                    r"an? (?:[a-z-]+ )?(?:medical )?student)\b.*)|"
                    r"(?:hi|hello|hey|good (?:morning|afternoon|evening))(?: there| [a-z]+)?,? i(?:'m| am) "
                    r"(?!sorry|going|gonna|about to|wondering|thinking|not\b|worried|just\b)[a-z].*",
    "greeting": r"(?:hi|hello|hey|good (?:morning|afternoon|evening))(?: there| doctor)?(?:,? i(?:'m| am) .+)?",
    "wellbeing": r"(?:how are you(?: doing)?|how's it going)(?: today)?",
    "weather": r".*\b(?:weather|sunny|raining|rainy|snowing|(?:nice|lovely|cold|warm) (?:day|out(?:side)?))\b.*",
    "thanks": r"(?:thanks|thank you)\b.*",
    "reassurance": r"(?:i(?:'m| am) sorry(?: to hear that)?|that sounds (?:really )?(?:painful|hard|rough|frustrating)|"
                   r"(?:you can |please )?take your time|(?:there(?:'s| is) )?no rush)",
    "farewell": r"(?:bye|goodbye|see you(?: later)?|take care)",
    "comfort": r"(?:are you|you) (?:comfortable|okay (?:there|in that chair))|"
               r"(?:would|do) you (?:like|want|need) (?:some )?(?:water|a drink|a seat)",
    "consent": r"(?:(?:can|could|may) i|(?:is it|would it be) (?:ok|okay|all right|alright) if i|"
               r"would you mind if i|do you mind if i) (?:just |quickly )?(?:take a (?:quick )?look|"
               r"have a (?:quick )?look|examine|check|feel|press|palpate|test|move|listen to|look at|measure|"
               r"start the exam|ask (?:you )?(?:a (?:few|couple of) |some )?(?:quick )?(?:more )?questions?)\b.*",
    "schedule": r"(?:when|what time) (?:do|did|will) you (?:start|finish|leave|go to) work",
    "confirm": r"(?:(?:is|was) that (?:right|correct|ok(?:ay)?)|(?:have|did) i (?:got|get) (?:that|it|everything) right|"
               r"does that sound (?:right|correct|about right|ok(?:ay)?)|(?:is that|that's) (?:a )?fair summary)",
    "personal": r"(?:.*\b(?:favourite|favorite|grow up|born|from originally|where are you from|"
                r"where do you live|movies?|films?|music|tv shows?|weekend|holidays?|vacation)\b.*|"
                r"(?:do|would) you (?:ever )?(?:like|enjoy|prefer) .+)",
}
SMALL_TALK = {key: re.compile(pattern) for key, pattern in SMALL_TALK.items()}

# Asking the patient to say the last reply again.
REPEAT_REQUEST = re.compile(
    r"(?:sorry,? )?(?:(?:can|could|would) you (?:please )?(?:repeat|say) (?:that|it|what you said)(?: again)?(?: please)?|"
    r"(?:can|could) you say that one more time|what did you (?:just )?say|(?:sorry|pardon)(?: me)?|come again|"
    r"i didn't (?:quite )?(?:catch|hear) (?:that|you|what you said))"
)

# Telling the patient what comes next, e.g. "Okay, I'm going to examine your wrist now."
EXAM_ANNOUNCEMENT = re.compile(
    r"\b(?:i(?:'m| am) (?:going to|gonna|about to)|i(?:'ll| will)|let me|i(?:'d| would) like to|i want to|"
    r"we(?:'re| are) going to|we(?:'ll| will)|let's)(?: just| now| quickly)? "
    r"(?:examine|take a (?:quick )?look|have a (?:quick )?look|look at|check|feel|press|palpate|test|move)\b"
)
# An open invitation for anything the patient has not said yet.
ANYTHING_ELSE = re.compile(
    r"(?:(?:and |so )?(?:is|was) there |do you have |have you got |(?:are|were) there )?"
    r"(?:anything else|any other (?:concerns?|worries|questions?|problems?)|any (?:concerns?|worries|questions?) "
    r"(?:for me|you(?:'d| would) like to (?:ask|raise|mention))|"
    r"anything (?:on your mind|you(?:'re| are) worried about))"
    r"(?: (?:that )?(?:you(?:'d| would) like to (?:tell me|mention|add|share|ask|talk about)|you want(?: me)? to "
    r"(?:tell me|mention|add|know)|i should know|on your mind|bothering you|worrying you|you(?:'re| are) worried about|"
    r"we should (?:talk about|discuss)))?(?: (?:at all|today|before we (?:start|go on|finish)))?"
)

# Keys the semantic interpreter may return for ordinary conversation. Their wording comes from LINES.
RESPONSES = {
    key: LINES["default"][key]
    for key in ("greeting", "wellbeing", "weather", "thanks", "reassurance", "farewell", "comfort", "consent",
                "schedule", "personal", "acknowledge", "unknown")
}
UNKNOWN_HISTORY = {
    "household": "I'd rather keep that to myself, if that's all right.",
    "substances": "I'd rather keep that private.",
    "smoking": "I'd rather keep that private.",
    "alcohol": "I'd rather keep that private.",
    "recreational_drugs": "I'd rather keep that private.",
    "hobbies": "Nothing in particular comes to mind.",
}

QUESTION_START = re.compile(
    r"^(?:what|when|where|who|which|why|how|did|do|does|have|has|are|is|can|could|would|were|was|any|"
    r"tell me|describe|show me|point to)\b"
)


def small_talk(clause: str) -> str | None:
    return next((topic for topic, pattern in SMALL_TALK.items() if pattern.fullmatch(clause)), None)


def line_options(case_id: str, key: str) -> list[str]:
    return LINES.get(case_id, {}).get(key) or LINES["default"][key]


def all_lines(key: str) -> set[str]:
    """Every variant of a line across patients, for recognising it in an earlier reply."""
    return {line for lines in LINES.values() if isinstance(lines, dict) for line in lines.get(key, [])}


def said(line: str, text: str) -> bool:
    if line.endswith(" "):  # A lead-in such as "Like I said, " continues into the authored sentence.
        return f" {line}" in f" {text}"
    return f" {line} " in f" {text} "


class LinePicker:
    """Chooses each line's next variant from what the patient has already said in this encounter.

    A line keeps its wording within one reply, so two clauses with the same answer still read as one sentence.
    """

    def __init__(self, case_id: str, earlier_replies: Iterable[str]):
        self.case_id = case_id
        self.earlier = list(earlier_replies)
        self.chosen: dict[str, str] = {}

    def __call__(self, key: str) -> str:
        if key not in self.chosen:
            options = line_options(self.case_id, key)
            uses = sum(any(said(option, text) for option in options) for text in self.earlier)
            self.chosen[key] = options[uses % len(options)]
        return self.chosen[key]


def conversational_reply(case_id: str, topic: str, pick: LinePicker | None = None) -> str:
    return pick(topic) if pick else line_options(case_id, topic)[0]
