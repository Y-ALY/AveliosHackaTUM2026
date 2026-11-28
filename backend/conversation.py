"""Short patient responses that don't disclose any of the case history."""

import re

SMALL_TALK = {
    "greeting": r"(?:hi|hello|hey|good (?:morning|afternoon|evening))(?: there| doctor)?(?:,? i(?:'m| am) .+)?",
    "wellbeing": r"(?:how are you(?: doing)?|how's it going)(?: today)?",
    "weather": r".*\b(?:weather|sunny|raining|rainy|snowing|(?:nice|lovely|cold|warm) (?:day|out(?:side)?))\b.*",
    "thanks": r"(?:thanks|thank you)\b.*",
    "reassurance": r"(?:i(?:'m| am) sorry(?: to hear that)?|that sounds (?:really )?(?:painful|hard|rough|frustrating)|"
                   r"(?:you can |please )?take your time|(?:there(?:'s| is) )?no rush)",
    "farewell": r"(?:bye|goodbye|see you(?: later)?|take care)",
    "comfort": r"(?:are you|you) (?:comfortable|okay (?:there|in that chair))|"
               r"(?:would|do) you (?:like|want|need) (?:some )?(?:water|a drink|a seat)",
    "consent": r"(?:can|could|may|would it be all right if) i (?:take a look|have a look|"
               r"examine you|examine your (?:wrist|ankle|shoulder)|start the exam)(?: now)?",
    "schedule": r"(?:when|what time) (?:do|did|will) you (?:start|finish|leave|go to) work",
    "personal": r"(?:.*\b(?:favourite|favorite|grow up|born|from originally|where are you from|"
                r"where do you live|movies?|films?|music|tv shows?|weekend|holidays?|vacation)\b.*|"
                r"(?:do|would) you (?:ever )?(?:like|enjoy|prefer) .+)",
}
SMALL_TALK = {key: re.compile(pattern) for key, pattern in SMALL_TALK.items()}

RESPONSES = {
    "greeting": "Hello.",
    "wellbeing": "I'm doing all right, thanks for asking.",
    "weather": "I haven't been paying much attention to the weather today.",
    "thanks": "You're welcome.",
    "reassurance": "Thanks, I appreciate that.",
    "farewell": "Bye. Thanks for your time.",
    "comfort": "I'm fine for now, thanks.",
    "consent": "Yes, that's fine.",
    "schedule": "I haven't got my schedule in front of me.",
    "personal": "Oh, I haven't really got an answer for that.",
    "acknowledge": "Mm-hm. I'm listening.",
    "unknown": "I'm not sure about that.",
}
PERSONALITY_LINES = {
    "wrist-fall": {"wellbeing": "I'm doing all right, thanks.", "unknown": "I couldn't tell you off the top of my head."},
    "ankle-twist": {"wellbeing": "I'm doing okay, thanks for asking!", "unknown": "Honestly, I'm not sure about that one."},
    "shoulder-overhead": {"wellbeing": "I'm doing all right. Thank you for asking.", "unknown": "I'm afraid I don't know."},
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


def conversational_reply(case_id: str, topic: str) -> str:
    return PERSONALITY_LINES.get(case_id, {}).get(topic, RESPONSES[topic])
