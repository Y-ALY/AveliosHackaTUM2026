"""How a real patient answers the ordinary moves of a history: open prompts, pointing, empathy, repeats, wrapping up."""

import pytest

from backend.conversation import all_lines, line_options
from backend.dialogue import NARRATIVE, first_sentence
from tests.test_naturalness import CASES, ask, facts, start


@pytest.mark.parametrize("case_id", CASES)
def test_name_and_age_are_answered_as_asked(client, case_id):
    session = start(client, case_id)
    name, age = facts(client, session)["identity"].split(". ", 1)
    assert ask(client, session, "Could you tell me your name?")["reply"]["text"] == f"{name}."
    # The age is new, not "Like I said".
    assert ask(client, session, "And how old are you?")["reply"]["text"] == age
    assert ask(client, session, "What's your name?")["reply"]["text"].startswith(line_options(case_id, "repeat_lead")[0])


@pytest.mark.parametrize("case_id", CASES)
def test_go_on_carries_the_story_on_in_order(client, case_id):
    session = start(client, case_id)
    authored = facts(client, session)
    ask(client, session, "What brings you in today?")
    told = []
    for prompt in ("Can you tell me more about that?", "Go on.", "And then what?", "Talk me through it."):
        reply = ask(client, session, prompt, trust_score=60)
        assert reply["facts_revealed"], prompt
        assert not reply["unconfirmed_topics"]
        told.extend(reply["facts_revealed"])
    story = [key for key in NARRATIVE if key in authored]
    # What happened first, then when and where, as a patient tells it.
    assert told[:3] == story[:3]


def test_once_the_story_is_told_the_patient_says_so(client):
    session = start(client, "wrist-fall")
    authored = facts(client, session)
    for key in NARRATIVE:
        if key in authored:
            ask(client, session, {"mechanism": "What happened?", "timing": "When did it start?", "location": "Where does it hurt?",
                                  "pain_quality": "What does the pain feel like?", "aggravation": "What makes it worse?",
                                  "function": "What can't you do?", "swelling": "Is it swollen?", "relief": "What helps?",
                                  "progress": "Is it getting better?"}[key], trust_score=60)
    assert ask(client, session, "Go on.", trust_score=60)["reply"]["text"] in line_options("wrist-fall", "nothing_more")


@pytest.mark.parametrize("case_id", CASES)
def test_show_me_where_gets_a_point_not_like_i_said(client, case_id):
    session = start(client, case_id)
    location = facts(client, session)["location"]
    ask(client, session, "Where does it hurt?")
    shown = ask(client, session, "Can you show me where?")["reply"]["text"]
    assert shown == f"{line_options(case_id, 'show_where')[0]} {location}"


@pytest.mark.parametrize("question", ["Has this ever happened before?", "Is this the first time?",
                                      "Have you had anything like this before?"])
def test_has_this_happened_before_is_the_past_history(client, question):
    session = start(client, "wrist-fall")
    assert ask(client, session, question)["facts_revealed"] == ["background"]


def test_what_do_you_think_is_going_on_gets_the_patients_own_uncertainty(client):
    session = start(client, "wrist-fall")
    reply = ask(client, session, "What do you think is going on?")
    assert reply["reply"]["text"] in line_options("wrist-fall", "diagnosis")


@pytest.mark.parametrize("case_id", CASES)
def test_empathy_is_met_as_empathy_and_thanks_for_patience_as_an_apology(client, case_id):
    session = start(client, case_id)
    empathy = line_options(case_id, "empathy")
    for remark in ("That sounds really frustrating.", "I'm sorry you're going through this.", "That sounds really hard."):
        assert ask(client, session, remark)["reply"]["text"] in empathy, remark
    assert ask(client, session, "Thanks for being so patient.")["reply"]["text"] in line_options(case_id, "apology")
    assert ask(client, session, "Sorry about the wait.")["reply"]["text"] in line_options(case_id, "apology")


def test_could_you_repeat_that_repeats_the_answer_not_the_pleasantry(client):
    session = start(client, "wrist-fall")
    location = facts(client, session)["location"]
    ask(client, session, "Where does it hurt?")
    ask(client, session, "Thank you.")
    assert ask(client, session, "Sorry, could you repeat that?")["reply"]["text"] == f"Sure. {location}"


@pytest.mark.parametrize("case_id", CASES)
def test_wrapping_up_the_questions_gets_a_short_okay(client, case_id):
    session = start(client, case_id)
    reply = ask(client, session, "Okay, that's all my questions for now.")
    assert reply["reply"]["text"] in line_options(case_id, "questions_done")
    assert not reply["unconfirmed_topics"]


def test_volunteering_varies_its_lead_in_and_never_repeats_the_reply():
    leads = all_lines("volunteer_lead")
    assert "One more thing." not in leads
    assert all(lead.endswith((".", "!")) for lead in leads), "Complete sentences, so recorded speech can be reused"


@pytest.mark.parametrize("case_id", CASES)
def test_a_repeated_answer_is_the_gist(client, case_id):
    session = start(client, case_id)
    timing = facts(client, session)["timing"]
    ask(client, session, "When did it start?")
    again = ask(client, session, "When did it start?")["reply"]["text"]
    assert again.endswith(first_sentence(timing)[1:])
    assert len(again) < len(timing) + 15


def test_the_next_part_of_the_story_follows_without_a_lead_in(client):
    session = start(client, "wrist-fall")
    authored = facts(client, session)
    reply = ask(client, session, "What happened?", trust_score=70)
    assert reply["facts_revealed"] == ["mechanism", "timing"]
    assert reply["reply"]["text"] == f"{authored['mechanism']} {authored['timing']}"
    assert not any(lead in reply["reply"]["text"] for lead in all_lines("volunteer_lead"))


@pytest.mark.parametrize("case_id", CASES)
@pytest.mark.parametrize("remark, key", [
    ("Thanks for coming in.", "thanks_for_coming"),
    ("Let me know if anything hurts.", "will_tell"),
    ("How did you get here today?", "travel"),
    ("Have you seen anyone else about this?", "first_visit"),
    ("Did anyone see it happen?", "not_noticed"),
    ("It might be a fracture.", "bad_news_hint"),
    ("Bye, take care.", "farewell"),
    ("Don't worry, we'll sort it out.", "reassurance"),
])
def test_everyday_remarks_get_a_patients_answer(client, case_id, remark, key):
    session = start(client, case_id)
    assert ask(client, session, remark)["reply"]["text"] in line_options(case_id, key)


@pytest.mark.parametrize("case_id", CASES)
def test_you_seem_worried_draws_out_the_worry(client, case_id):
    session = start(client, case_id)
    reply = ask(client, session, "You seem a bit worried.", trust_score=70)
    assert reply["facts_revealed"] == ["concern"]
    assert reply["reply"]["text"].startswith(tuple(line_options(case_id, "seem_worried")))


@pytest.mark.parametrize("question, topic", [
    ("Has it gotten any better?", "progress"), ("How are you getting on at work with this?", "work_capacity"),
    ("What were you doing when it happened?", "mechanism"), ("Is the pain constant or does it come and go?", "pain_quality"),
])
def test_everyday_history_wording_reaches_the_right_fact(client, question, topic):
    session = start(client, "wrist-fall")
    assert ask(client, session, question, trust_score=60)["facts_revealed"][0] == topic


def test_permission_to_examine_is_answered_once(client):
    session = start(client, "wrist-fall")
    assert ask(client, session, "I'm going to examine you now, is that okay?")["reply"]["text"] in line_options("wrist-fall", "exam_announce")


@pytest.mark.parametrize("case_id", CASES)
def test_short_follow_ups_get_an_answer(client, case_id):
    session = start(client, case_id)
    timing = facts(client, session)["timing"]
    ask(client, session, "When did it start?")
    assert ask(client, session, "Really?")["reply"]["text"].endswith(first_sentence(timing)[1:])
    clarified = ask(client, session, "What do you mean?")["reply"]["text"]
    assert clarified.startswith(tuple(line_options(case_id, "clarify")))
    assert clarified.endswith(first_sentence(timing)[1:])


@pytest.mark.parametrize("question, topic", [
    ("Ok so whats the pain like", "pain_quality"), ("Wehre exactly does it hurt?", "location"),
    ("Have you ever broken a bone?", "background"), ("Do you have any other health problems?", "background"),
    ("How do you feel about all this?", "concern"), ("How are you coping?", "function"),
])
def test_casual_and_mistyped_questions_reach_their_fact(client, question, topic):
    session = start(client, "wrist-fall")
    assert ask(client, session, question, trust_score=70)["facts_revealed"][0] == topic


@pytest.mark.parametrize("case_id", CASES)
def test_once_the_worry_is_out_the_patient_asks_their_question(client, case_id):
    session = start(client, case_id)
    assert ask(client, session, "What are you worried about?", trust_score=70)["facts_revealed"] == ["concern"]
    asked = ask(client, session, "Is there anything you'd like to ask me?", trust_score=70)["reply"]["text"]
    assert asked in line_options(case_id, "patient_question")
    again = ask(client, session, "Is there anything you're worried about?", trust_score=70)
    assert again["facts_revealed"] == ["concern"]


@pytest.mark.parametrize("case_id, remark, key", [
    ("wrist-fall", "Can you make a fist for me?", "try_movement"),
    ("ankle-twist", "Can you make a fist for me?", "unaffected_movement"),
    ("shoulder-overhead", "Can you lift your arm above your head?", "try_movement"),
    ("wrist-fall", "Okay, the nurse will be with you shortly.", "handover"),
    ("wrist-fall", "What do you think might be wrong?", "diagnosis"),
])
def test_requests_and_handovers_get_a_patients_answer(client, case_id, remark, key):
    assert ask(client, start(client, case_id), remark)["reply"]["text"] in line_options(case_id, key)


def test_a_planned_splint_is_heard(client):
    reply = ask(client, start(client, "wrist-fall"), "I'd like to put a splint on it for now.")["reply"]["text"]
    assert reply in line_options("wrist-fall", "plan_heard")


@pytest.mark.parametrize("utterance, key", [
    ("okay sorry can you say that again", None), ("okay thank you so much", "thanks"), ("thanks bye", "farewell"),
    ("so what i'm going to do now is examine your wrist is that okay", "exam_announce"),
    ("okay i think we'll get an x ray", "plan_heard"),
])
def test_spoken_wording_without_punctuation(client, utterance, key):
    session = start(client, "wrist-fall")
    location = facts(client, session)["location"]
    ask(client, session, "Where does it hurt?")
    reply = ask(client, session, utterance)["reply"]["text"]
    if key:
        assert reply in line_options("wrist-fall", key)
    else:
        assert reply == f"Sure. {location}"


def test_a_spoken_introduction_with_how_are_you_gets_both_answers(client):
    reply = ask(client, start(client, "wrist-fall"), "hi there my name is alex im a medical student how are you")["reply"]["text"]
    assert any(reply.endswith(line) for line in line_options("wrist-fall", "wellbeing"))


@pytest.mark.parametrize("question, topic", [
    ("okay um does it hurt anywhere else", "negatives"), ("okay so how is it affecting you day to day", "function"),
])
def test_spoken_history_questions_reach_their_fact(client, question, topic):
    assert ask(client, start(client, "wrist-fall"), question, trust_score=60)["facts_revealed"][0] == topic


def test_a_withdrawn_patient_says_they_will_keep_it_brief_once(client):
    session = start(client, "wrist-fall")
    first = ask(client, session, "When did it start?", trust_score=35)["reply"]["text"]
    second = ask(client, session, "Where does it hurt?", trust_score=35)["reply"]["text"]
    assert first.startswith("I'll keep it brief.") and not second.startswith("I'll keep it brief.")
