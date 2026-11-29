"""Authored companion personalities and separately labelled dialogue."""
import re

PERSONALITIES = {
    "quiet": {
        "label": "Quiet and observant",
        "description": "Listens and speaks when addressed by name.",
        "intro": "Hello. I'm {name}. I'll sit here quietly.",
        "reply": "I'm happy to help if there's something specific you'd like to ask me.",
    },
    "supportive": {
        "label": "Warm and supportive",
        "description": "Speaks when invited or when the patient holds back the fact they know.",
        "intro": "Hi, I'm {name}. I'm here to support them.",
        "reply": "I'm here for them. Take your time.",
    },
    "forthright": {
        "label": "Forthright and proactive",
        "description": "Offers their observation when invited, when the patient holds back, or when asked what else the student should know.",
        "intro": "I'm {name}. I can fill in what I saw.",
        "reply": "I'll let them tell you the rest. I can chip in if I saw something.",
    },
}

OPEN_INVITATION = re.compile(r"\b(?:anything else|what else|what should i know)\b", re.I)


def addressed(text: str, name: str) -> bool:
    # A name used as a form of address, or a request to hear from that person.
    names = "|".join(re.escape(part) for part in dict.fromkeys([name, name.split()[0]]))
    return bool(re.search(rf"(?:^|[.!?])\s*(?:{names})\s*[,?:]|\b(?:ask|hear from)\s+(?:{names})\b", text, re.I))
