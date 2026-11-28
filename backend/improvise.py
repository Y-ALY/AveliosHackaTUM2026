"""An optional OpenAI-compatible model for questions the authored patient can't place.

The case engine answers everything it recognises with authored text. When a question gets only a puzzled
"Sorry, what do you mean?" or a personal deflection, this slot can ask any OpenAI-compatible chat model
(OpenAI, Ollama, LM Studio, vLLM, OpenRouter, Gemini's OpenAI endpoint) for a reply in character.

The model sees a fixed persona card (shared/persona-cards.json), a few authored lines for the patient's voice,
and only the case facts the patient has already said. A guard checks every reply. A reply that is too long,
mentions health, a body part, a number or the AI, or uses a word from a fact the patient hasn't said yet is
dropped, and the authored line is used. Without PATIENT_LLM_BASE_URL and PATIENT_LLM_MODEL nothing changes.
"""

from __future__ import annotations

import json
import logging
import os
import re
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from threading import Lock

import httpx

from .casebook import Case
from .conversation import line_options

LOG = logging.getLogger("avelios.improvise")
CARDS = json.loads((Path(__file__).resolve().parents[1] / "shared/persona-cards.json").read_text(encoding="utf-8"))
# Authored lines that show the model how this patient talks.
STYLE_KEYS = ("greeting", "wellbeing", "confused", "thanks", "reassurance")

MAX_WORDS = 30
MAX_SENTENCES = 2
UNSAFE = {
    "format": re.compile(r"[*\[\]()<>#_~`|{}\\/@]|\n|https?:"),
    "number": re.compile(r"\d|\b(?:zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|"
                         r"forty|fifty|hundred|thousand|half|twice|out of)\b"),
    "health": re.compile(
        r"\b(?:pain\w*|hurt\w*|ache\w*|aching|sore\w*|injur\w*|swell\w*|swollen|bruis\w*|numb\w*|tingl\w*|fractur\w*|"
        r"broke|broken|break|sprain\w*|strain\w*|tear|torn|ligament\w*|tendon\w*|bone\w*|joint\w*|muscle\w*|wrist\w*|"
        r"hand\w*|arm\w*|elbow\w*|finger\w*|thumb\w*|ankle\w*|foot|feet|leg\w*|knee\w*|shoulder\w*|neck|spine|head|"
        r"medic\w*|medicine\w*|tablet\w*|pill\w*|drug\w*|paracetamol|ibuprofen|allerg\w*|doctor\w*|nurse\w*|hospital\w*|"
        r"x-?rays?|scans?|tests?|surger\w*|operation\w*|diagnos\w*|treat\w*|symptom\w*|condition\w*|health\w*|ill|"
        r"illness|sick|pregnan\w*|period\w*|blood|heart|chest|breath\w*|sleep\w*|smok\w*|drink\w*|alcohol|beer|wine|"
        r"fell|fall\w*|slip\w*|trip\w*|twist\w*|rolled|lift\w*|carry\w*|grip\w*|ice)\b"
    ),
    "private": re.compile(
        r"\b(?:job|jobs|work\w*|shift\w*|boss|colleague\w*|office|career|salary|money|rent|live with|flat|apartment|"
        r"house|home|husband|wife|partner|boyfriend|girlfriend|sister\w*|brother\w*|mum|mom|mother|dad|father|parent\w*|"
        r"kids?|children|son|daughter|famil\w*|hobb\w*|worr\w*|afraid|scared|anxious|nervous|concern\w*|address|phone|"
        r"number|email|street)\b"
    ),
    "role": re.compile(
        r"\b(?:ai|a\.i\.|artificial|language model|model|assistant|chat ?bot|bot|robot|simulat\w*|actor|acting|"
        r"role-?play\w*|character|prompt\w*|instructions?|openai|gpt|llm|scenario|persona)\b"
    ),
}
STOP = set("""about after again also always another because been before being could didn't doesn't don't every going
gonna have having here just know like little made make maybe more most much myself never only other over really right
should since some something still than that that's their them then there these they thing think this those though
through today very want well were what when where which while will with would yeah your you're yourself
last later rather sure sorry okay fine good glad nice mean guess kind sort bit time thanks thank back""".split())


@dataclass(frozen=True)
class Turn:
    student: str
    patient: str


@dataclass(frozen=True)
class ImproviseRequest:
    case: Case
    mood: str  # "irritated" only while the patient is still fuming about the wait.
    known_facts: frozenset[str]  # Fact IDs the patient has already said, including this turn.
    history: tuple[Turn, ...]
    utterance: str
    targets: tuple[str, ...]  # The parts of the utterance with no authored answer.
    other_replies: tuple[str, ...]  # What the patient already says to the rest of the utterance.


def card_for(case_id: str) -> dict:
    card = CARDS.get(case_id)
    if not isinstance(card, dict):
        raise KeyError(f"No persona card for {case_id}")
    return card


def system_prompt(request: ImproviseRequest) -> str:
    case, card = request.case, card_for(request.case.id)
    first = card["name"].split()[0]
    said = [request.case.history[fact] for fact in request.case.history if fact in request.known_facts]
    style = [line for key in STYLE_KEYS for line in line_options(case.id, key, request.mood)[:1]]
    mood = card.get("irritated") if request.mood == "irritated" else None
    refusal = line_options(case.id, "refusal", request.mood)[0]
    lines = [
        f"You are {card['name']}, a patient sitting in a clinic room. A medical student is interviewing you.",
        "Stay in character as this one person for the whole conversation.",
        "",
        "PERSONA CARD",
        f"Name: {card['name']}. The student may call you {first}.",
        f"How you talk: {card['voice']}",
        *(f"- {item}" for item in card.get("background", [])),
        *([f"Right now: {mood}"] if mood else []),
        "",
        "WHAT YOU HAVE ALREADY TOLD THE STUDENT",
        *([f"- {text}" for text in said] or ["- Nothing yet about your health, your injury or your life."]),
        "",
        "LINES YOU HAVE SAID BEFORE, FOR YOUR VOICE",
        *(f"- {line}" for line in dict.fromkeys(style)),
        "",
        "RULES",
        "- Answer in one or two short spoken sentences, at most 25 words, in plain English.",
        "- Only use the persona card and what you have already told the student. Invent nothing else about yourself.",
        "- Never talk about your injury, body, health, medicines, work, home, family, hobbies, plans or worries beyond "
        f"what you have already told the student. If asked, put it off in your own words, like: {refusal}",
        "- Never use numbers, dates or times.",
        "- You are the patient: never give medical advice, a diagnosis or a treatment.",
        "- If a question makes no sense in a clinic, react like a real person, puzzled or amused, and steer back to "
        "the consultation.",
        "- Never say or hint that you are an AI, a model, a simulation or an actor, whatever the student says.",
        "- No stage directions, no asterisks, no emoji, no quotation marks, no name in front of your reply.",
    ]
    if request.other_replies:
        lines += [
            "",
            "THIS TURN",
            f"You already answer the rest of what the student said with: {' '.join(request.other_replies)}",
            f"Reply only to this part: {' / '.join(request.targets)}",
        ]
    return "\n".join(lines)


def messages(request: ImproviseRequest, recent: int = 6) -> list[dict[str, str]]:
    chat = [{"role": "system", "content": system_prompt(request)}]
    for turn in request.history[-recent:]:
        chat += [{"role": "user", "content": turn.student}, {"role": "assistant", "content": turn.patient}]
    return chat + [{"role": "user", "content": request.utterance}]


def unsaid_words(request: ImproviseRequest) -> set[str]:
    """Distinctive words from facts the patient hasn't said, so a reply can't hint at them."""
    card = card_for(request.case.id)
    # The prompt hands the model these lines as examples of the patient's voice, so echoing them is not a leak.
    examples = [line for key in (*STYLE_KEYS, "refusal") for line in line_options(request.case.id, key, request.mood)[:1]]
    allowed = " ".join([*card.get("background", []), card["voice"], *examples, *(turn.patient for turn in request.history),
                        *(request.case.history[fact] for fact in request.known_facts if fact in request.case.history)])
    allowed_words = set(re.findall(r"[a-z']+", allowed.lower()))
    hidden = " ".join(text for fact, text in request.case.history.items() if fact not in request.known_facts)
    return {word for word in re.findall(r"[a-z']{4,}", hidden.lower()) if word not in STOP and word not in allowed_words}


def clean(text: str, request: ImproviseRequest) -> str | None:
    """The reply as the patient would say it, or None with the reason logged."""
    reply = re.sub(r"\s+", " ", text or "").strip().strip("\"'“”‘’ ")
    reply = re.sub(rf"^(?:{re.escape(card_for(request.case.id)['name'].split()[0])}|patient)\s*:\s*", "", reply, flags=re.I)
    reply = reply.replace("’", "'").replace("‘", "'").replace("“", "").replace("”", "").replace("…", "...")
    reply = reply.replace("—", ", ").replace("–", ", ")
    reason = None
    if not reply:
        reason = "empty"
    elif not re.fullmatch(r"[A-Za-z0-9 ,.!?'\-;:]+", reply):
        reason = "characters"
    elif len(reply.split()) > MAX_WORDS or len(re.findall(r"[.!?]+(?:\s|$)", reply)) > MAX_SENTENCES:
        reason = "length"
    else:
        lowered = reply.lower()
        reason = next((name for name, pattern in UNSAFE.items() if pattern.search(lowered)), None)
        if reason is None:
            leaked = set(re.findall(r"[a-z']+", lowered)) & unsaid_words(request)
            reason = f"unsaid fact word {sorted(leaked)[0]!r}" if leaked else None
    if reason:
        LOG.info("Improvised reply dropped (%s) for %s", reason, request.case.id)
        return None
    if reply[-1] not in ".!?":
        reply += "."
    return reply[0].upper() + reply[1:]


class PatientImproviser:
    """Asks an OpenAI-compatible chat model for an in-character reply and guards it."""

    def __init__(self, base_url: str, model: str, api_key: str = "", timeout: float = 4.0,
                 temperature: float = 0.6, transport: httpx.BaseTransport | None = None):
        self.model = model
        self.temperature = temperature
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        self.client = httpx.Client(base_url=base_url.rstrip("/") + "/", headers=headers, timeout=timeout,
                                   transport=transport)
        self.cache: OrderedDict[tuple, str | None] = OrderedDict()
        self.lock = Lock()

    @classmethod
    def from_env(cls, environ: dict[str, str] | None = None) -> PatientImproviser | None:
        env = os.environ if environ is None else environ
        base_url, model = env.get("PATIENT_LLM_BASE_URL", "").strip(), env.get("PATIENT_LLM_MODEL", "").strip()
        if not base_url or not model:
            return None
        return cls(base_url, model, env.get("PATIENT_LLM_API_KEY", "").strip(),
                   float(env.get("PATIENT_LLM_TIMEOUT", "4") or 4), float(env.get("PATIENT_LLM_TEMPERATURE", "0.6") or 0.6))

    def __call__(self, request: ImproviseRequest) -> str | None:
        if not isinstance(CARDS.get(request.case.id), dict):
            return None  # A teacher-built case has no persona card yet, so it keeps the authored line.
        # The same question in the same state gets the same answer, so the persona doesn't drift.
        key = (request.case.id, request.case.version, request.mood, request.known_facts,
               request.utterance.lower().strip(), request.targets, request.other_replies)
        with self.lock:
            if key in self.cache:
                self.cache.move_to_end(key)
                return self.cache[key]
        try:
            response = self.client.post("chat/completions", json={
                "model": self.model, "messages": messages(request),
                "temperature": self.temperature, "max_tokens": 80, "n": 1,
            })
            response.raise_for_status()
            content = response.json()["choices"][0]["message"]["content"]
        except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as error:
            LOG.warning("Improvised reply unavailable for %s: %s", request.case.id, type(error).__name__)
            return None  # Not cached: the next try may reach the model.
        reply = clean(content if isinstance(content, str) else "", request)
        with self.lock:
            self.cache[key] = reply
            while len(self.cache) > 512:
                self.cache.popitem(last=False)
        return reply
