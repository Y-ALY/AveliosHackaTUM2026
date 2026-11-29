"""Talking about an exam just done, and the results visit, as a patient would."""

import pytest

from backend.conversation import line_options
from tests.test_press_palpation import press, spots

API = "/api/v1/sessions"


def start(client, case_id):
    return client.post(API, json={"case_id": case_id}).json()


def ask(client, session, text):
    return client.post(f"{API}/{session['session_id']}/utterances", json={"text": text, "trust_score": 70}).json()["reply"]["text"]


@pytest.mark.parametrize("case_id", ["wrist-fall", "ankle-twist", "shoulder-overhead"])
def test_after_pressing_on_the_sore_spot_and_a_healthy_one(client, case_id):
    session = start(client, case_id)
    tender, other = spots(session)
    assert press(client, session, tender).status_code == 200
    assert ask(client, session, "Did that hurt?").startswith("Yeah, that")
    assert ask(client, session, "Where exactly did you feel it?").startswith("I felt you pressing on my ")
    assert ask(client, session, "Is that where it usually hurts?") in line_options(case_id, "same_spot")
    assert ask(client, session, "Sorry about that.") in line_options(case_id, "sorry_hurt")
    assert press(client, session, other).status_code == 200
    assert ask(client, session, "And that?") == "No, that one didn't hurt."
    assert ask(client, session, "Which one hurt more?").startswith("The first one, on my ")


def test_how_has_it_been_before_the_news_gets_an_answer(client):
    session = start(client, "wrist-fall")
    ask(client, session, "What happened?")
    assert client.post(f"{API}/{session['session_id']}/results").status_code == 200
    reply = ask(client, session, "How has the wrist been since we last spoke?")
    assert reply.startswith("Still sore, honestly.")


def test_a_term_named_with_its_plain_meaning_needs_no_explaining(client):
    session = start(client, "wrist-fall")
    ask(client, session, "What happened?")
    client.post(f"{API}/{session['session_id']}/results")
    reply = ask(client, session, "The X-ray shows a small break in one of the bones in your wrist, called the scaphoid.")
    assert "scaphoid?" not in reply
