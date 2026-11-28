"""The optional persona model: when it is asked, what it sees, and which of its replies are dropped."""

import json
import re

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.conversation import line_options
from backend.dialogue import LocalDialogueAdapter
from backend.improvise import CARDS, UNSAFE, PatientImproviser
from backend.main import create_app

API = "/api/v1"
CASES = ("wrist-fall", "ankle-twist", "shoulder-overhead")


class FakeModel:
    """An OpenAI-compatible /chat/completions endpoint that records each request."""

    def __init__(self, reply="Ha, near Stuttgart, if you must know.", status=200):
        self.reply, self.status, self.requests = reply, status, []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/chat/completions"
        body = json.loads(request.content)
        self.requests.append({"body": body, "auth": request.headers.get("authorization")})
        if self.status != 200:
            return httpx.Response(self.status, json={"error": {"message": "unavailable"}})
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": self.reply}}]})

    @property
    def system(self) -> str:
        return self.requests[-1]["body"]["messages"][0]["content"]


@pytest.fixture
def model():
    return FakeModel()


@pytest.fixture
def api(model):
    improviser = PatientImproviser("http://llm.test/v1", "patient-model", "secret", transport=httpx.MockTransport(model))
    with TestClient(create_app(LocalDialogueAdapter(improviser))) as client:
        yield client


def start(api, case_id="wrist-fall", mood="calm"):
    return api.post(f"{API}/sessions", json={"case_id": case_id, "mood": mood}).json()


def ask(api, session, text, trust_score=50):
    response = api.post(f"{API}/sessions/{session['session_id']}/utterances", json={"text": text, "trust_score": trust_score})
    assert response.status_code == 200, response.text
    return response.json()


def test_the_slot_is_off_without_settings():
    assert PatientImproviser.from_env({}) is None
    assert PatientImproviser.from_env({"PATIENT_LLM_BASE_URL": "http://127.0.0.1:11434/v1"}) is None
    improviser = PatientImproviser.from_env({"PATIENT_LLM_BASE_URL": "http://127.0.0.1:11434/v1",
                                             "PATIENT_LLM_MODEL": "llama3.2:3b", "PATIENT_LLM_TIMEOUT": "2"})
    assert improviser.model == "llama3.2:3b" and improviser.client.timeout.read == 2


def test_an_unexpected_question_is_answered_from_the_persona_card(api, model):
    session = start(api)
    turn = ask(api, session, "Where did you grow up?")
    assert turn["reply"]["text"] == "Ha, near Stuttgart, if you must know."
    assert turn["interpreter"] == "improvised" and turn["facts_revealed"] == []
    request = model.requests[0]
    assert request["auth"] == "Bearer secret" and request["body"]["model"] == "patient-model"
    assert request["body"]["messages"][-1] == {"role": "user", "content": "Where did you grow up?"}
    assert "You are Nora Weber" in model.system and "Grew up in a small town near Stuttgart." in model.system
    # Gated facts and the case's own personality note (which names the bakery shift) never reach the model.
    for hidden in ("bakery", "sister", "shift", "trays", "Nora is practical"):
        assert hidden not in model.system


def test_the_model_sees_only_facts_already_said(api, model):
    session = start(api)
    location = ask(api, session, "Where does it hurt?")["reply"]["text"]
    ask(api, session, "What's your favourite food?")
    assert location in model.system
    assert "I slipped on wet steps" not in model.system
    assert model.requests[0]["body"]["messages"][1:3] == [
        {"role": "user", "content": "Where does it hurt?"}, {"role": "assistant", "content": location},
    ]


@pytest.mark.parametrize("text", ["What happened?", "Hi, I'm Ou, one of the students.", "Any paraesthesia?",
                                  "Do you have any family history of arthritis?", "What's your phone number?",
                                  "That must be really painful.", "So it's your left wrist?"])
def test_authored_answers_never_ask_the_model(api, model, text):
    turn = ask(api, start(api), text)
    assert model.requests == [] and turn["interpreter"] != "improvised"


def test_an_unexpected_part_beside_an_authored_part_is_answered_in_place(api, model):
    turn = ask(api, start(api), "Hi! What's the capital of France?")
    assert turn["reply"]["text"] == "Hi. Ha, near Stuttgart, if you must know."
    assert "You already answer the rest of what the student said with: Hi." in model.system
    assert "Reply only to this part: what's the capital of france" in model.system


@pytest.mark.parametrize("reply", [
    "I work at a bakery, actually.",  # A gated fact not yet said.
    "My wrist is killing me.",  # The injury.
    "I'm about a three out of ten.",  # A number.
    "As an AI, I can't answer that.",  # Out of character.
    "*laughs* Stuttgart.",  # A stage direction.
    "Well, I grew up near Stuttgart, then I moved around a lot, and honestly I have lived in so many places over the "
    "years that it is hard to say where home is.",  # Too long.
    "I'll ask my sister.",  # Home life.
    "",
])
def test_a_reply_the_guard_drops_falls_back_to_the_authored_line(api, model, reply):
    model.reply = reply
    turn = ask(api, start(api), "Where did you grow up?")
    assert turn["reply"]["text"] == line_options("wrist-fall", "personal")[0]
    assert turn["interpreter"] == "local" and turn["facts_revealed"] == [] and len(model.requests) == 1


def test_a_fact_already_said_may_come_up_again(api, model):
    session = start(api)
    ask(api, session, "Where does it hurt?")
    model.reply = "Ha, mostly the thumb side, like I said."
    assert ask(api, session, "Tell me something about yourself.")["interpreter"] == "local"  # "thumb" is a body word.
    assert len(model.requests) == 1
    model.reply = "Plain and simple, like the rest of me."
    assert ask(api, session, "What's your favourite colour?")["reply"]["text"] == "Plain and simple, like the rest of me."


def test_an_unreachable_model_falls_back_and_is_tried_again(api, model):
    model.status = 503
    session = start(api)
    assert ask(api, session, "Where did you grow up?")["reply"]["text"] == line_options("wrist-fall", "personal")[0]
    model.status = 200
    assert ask(api, start(api), "Where did you grow up?")["interpreter"] == "improvised"
    assert len(model.requests) == 2


def test_the_same_question_in_the_same_state_is_answered_the_same_way(api, model):
    first = ask(api, start(api), "Where did you grow up?")["reply"]["text"]
    model.reply = "Somewhere else entirely."
    assert ask(api, start(api), "Where did you grow up?")["reply"]["text"] == first
    assert len(model.requests) == 1


def test_an_irritated_patient_improvises_irritated_until_calmed(api, model):
    session = start(api, "ankle-twist", "irritated")
    ask(api, session, "Where did you grow up?")
    assert "Right now: Has waited about an hour and a half" in model.system
    assert line_options("ankle-twist", "greeting", "irritated")[0] in model.system
    ask(api, session, "I'm so sorry about the long wait.")
    ask(api, session, "What's your favourite food?")
    assert "Right now:" not in model.system


@pytest.mark.parametrize("case_id", CASES)
def test_every_case_has_a_harmless_persona_card(case_id):
    card = CARDS[case_id]
    assert card["name"] and card["voice"] and card["background"] and card["irritated"]
    background = " ".join([card["voice"], *card["background"]]).lower()
    # The card says nothing the guard would stop the patient from saying.
    assert not any(pattern.search(background) for pattern in UNSAFE.values()), background
    assert not re.search(r"\b(?:bakery|sister|sound tech\w*|drum\w*|library|shelv\w*|show)\b", background)


def test_a_case_without_a_persona_card_keeps_the_authored_line(model):
    from pathlib import Path

    from backend.casebook import Casebook
    from backend.improvise import ImproviseRequest
    from backend.sessions import SessionStore

    improviser = PatientImproviser("http://llm.test/v1", "patient-model", transport=httpx.MockTransport(model))
    custom = Casebook(Path("backend/cases")).get("wrist-fall").model_copy(update={"id": "custom-demo"})
    request = ImproviseRequest(custom, "calm", frozenset(), (), "Where did you grow up?", ("where did you grow up",), ())
    assert improviser(request) is None and model.requests == []
    # A teacher-built case has no irritated lines either, so it arrives calm.
    assert SessionStore().start(custom, "irritated").mood == "calm"


@pytest.mark.parametrize("reply", ["I'd rather leave that for later.", "Ha, I'm not sure that matters right now. Last time I checked, I was here for help."])
def test_echoing_the_patients_own_example_lines_is_not_a_leak(api, model, reply):
    # The prompt offers the authored refusal as a model for putting things off, so its words are allowed back.
    model.reply = reply
    turn = ask(api, start(api), "Where did you grow up?")
    assert turn["reply"]["text"] == reply and turn["interpreter"] == "improvised"
