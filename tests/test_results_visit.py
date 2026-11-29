"""The results visit: breaking the imaging result to the patient, scored on SPIKES."""

import pytest
from fastapi.testclient import TestClient

from backend.main import create_app
from backend.results_visit import RESULTS

SPIKES_NORA = [
    "Hi Nora, is now a good time to talk about the results?",
    "What do you understand about why we did the X-ray?",
    "Would you like me to go through the results in detail?",
    "I'm afraid it's not the news we were hoping for. The X-ray shows a crack in a small bone at the base of your thumb, "
    "the scaphoid, which means the bone is broken.",
    "I can see this is a lot to take in.",
    "You'll need a cast for about six weeks, and I'll write you a sick note so you can take time off work or do light duties.",
    "Does that make sense? Any questions?",
]


@pytest.fixture(scope="module")
def api():
    with TestClient(create_app()) as client:
        yield client


def visit(api, case_id):
    session = api.post("/api/v1/sessions", json={"case_id": case_id}).json()
    path = f"/api/v1/sessions/{session['session_id']}"
    started = api.post(f"{path}/results")
    assert started.status_code == 200, started.text
    return path, started.json()


def say(api, path, *lines):
    return [api.post(f"{path}/utterances", json={"text": line}).json()["reply"]["text"] for line in lines]


def review(api, path):
    return api.get(f"{path}/results-review").json()


def met(result):
    return {step["id"]: step["met"] for step in result["steps"]}


def test_starting_the_visit_gives_the_student_the_report_and_is_idempotent(api):
    path, view = visit(api, "wrist-fall")
    assert view["visit"] == "results" and view["results_available"]
    assert view["results"]["finding"] == RESULTS["wrist-fall"]["report"]["finding"]
    assert api.post(f"{path}/results").json()["visit"] == "results"
    assert api.get(f"{path}/results-review").json()["disclosure"]["sequence"] is None
    fresh = api.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
    assert fresh["visit"] == "history" and fresh["results"] is None and fresh["results_available"]
    assert api.get(f"/api/v1/sessions/{fresh['session_id']}/results-review").status_code == 404


def test_the_wrist_pair_shares_the_report_and_checklist_with_distinct_reactions(api):
    nora_path, nora = visit(api, "wrist-fall")
    maya_path, maya = visit(api, "wrist-fall-maya")
    assert nora["results"]["finding"] == maya["results"]["finding"]
    assert "Nora" not in maya["results"]["teaching"]
    steps = [line.replace("Hi Nora", "Hello") for line in SPIKES_NORA]
    assert say(api, nora_path, *steps) != say(api, maya_path, *steps)
    assert met(review(api, nora_path)) == met(review(api, maya_path))


def test_a_full_spikes_conversation_meets_every_step_and_settles_the_patient(api):
    path, _ = visit(api, "wrist-fall")
    replies = say(api, path, *SPIKES_NORA)
    assert replies[3] == "Oh. So it is broken. Brilliant. And I'm meant to carry trays tomorrow."
    assert replies[4] == "Thanks. It's just... I can't really afford weeks off work."
    assert replies[5] == "Okay. If I can sort something out with work, I can live with that."
    result = review(api, path)
    assert all(met(result).values()), result["steps"]
    assert result["settled"] and not result["disclosure"]["blunt"] and result["disclosure"]["turns_before_news"] == 3
    # The evidence quotes the student's own words.
    assert result["steps"][1]["evidence"] == [{"sequence": 2, "quote": SPIKES_NORA[1]}]
    history = api.get(path).json()["history"]
    assert [turn["visit"] for turn in history] == ["results"] * len(SPIKES_NORA)
    assert all(turn["facts_revealed"] == [] for turn in history)


def test_blunt_news_with_jargon_lands_hard_and_ignored_feelings_are_counted(api):
    path, _ = visit(api, "wrist-fall")
    replies = say(api, path, "Your X-ray shows a scaphoid fracture.", "You'll need a cast for six weeks.",
                  "We'll do a follow-up X-ray.")
    assert replies[0].startswith("Wait. Broken? Just like that? Sorry, scaphoid?")
    assert replies[1] == "Sorry, I'm still stuck on the broken bit."
    assert replies[2].endswith("But what about work? I'm meant to be in tomorrow.")
    result = review(api, path)
    assert result["disclosure"]["blunt"] and result["disclosure"]["unexplained_jargon"] == ["scaphoid"]
    assert result["cues"]["missed"] == 2 and not result["settled"]
    assert not any(met(result)[step] for step in ("setting", "perception", "invitation", "knowledge", "emotions", "strategy"))


def test_news_that_contradicts_the_result_is_believed_and_flagged(api):
    path, _ = visit(api, "wrist-fall")
    replies = say(api, path, "Good news, it's not broken, just a sprain.",
                  "Sorry, I misread it. I'm afraid the X-ray shows the bone is broken.")
    assert replies == ["Oh, thank goodness. So I can work tomorrow?",
                       "Hang on. A minute ago you said it wasn't broken. Brilliant. And I'm meant to carry trays tomorrow."]
    result = review(api, path)
    assert not met(result)["accuracy"] and result["steps"][3]["evidence"][0]["sequence"] == 1
    # "Not just a sprain" is the truth, not a contradiction.
    path, _ = visit(api, "wrist-fall")
    assert say(api, path, "I'm afraid it's not just a sprain. The bone is broken.")[0].startswith("Oh. So it is broken.")
    assert met(review(api, path))["accuracy"]


def test_explaining_a_word_the_patient_asked_about_is_not_ignoring_them(api):
    path, _ = visit(api, "shoulder-overhead")
    replies = say(api, path, "What were you expecting the scan to show?",
                  "Unfortunately, the ultrasound shows a partial-thickness supraspinatus tear.",
                  "A supraspinatus is a tendon, which means part of the shoulder tendon is torn.",
                  "That must be frustrating.",
                  "We can ask your manager about lighter duties at the library while you do the physio.")
    assert "I'm afraid I don't know what supraspinatus means." in replies[1]
    assert replies[2] == "Mm."
    assert replies[3] == "Thank you. I just don't like asking colleagues to cover the shelving for me."
    assert replies[4] == "Right. If I can do lighter duties for a while, that's manageable."
    result = review(api, path)
    assert result["cues"] == {"offered": 1, "answered": 1, "missed": 0, "missed_evidence": []}
    assert result["disclosure"]["unexplained_jargon"] == [] and met(result)["knowledge"]


def test_good_news_needs_no_warning_shot_and_the_patient_still_has_a_worry(api):
    path, _ = visit(api, "ankle-twist")
    replies = say(api, path, "Good news, it's not broken, it's a sprain of the ligament.", "What worries you most?",
                  "Rest it, use ice and a brace, and see how the pedals feel before Saturday's show.")
    assert replies[0] == "Oh, thank god. Not broken! But Saturday... can I still play the show?"
    assert replies[2] == "Okay, okay. I can work with that. The band will understand."
    result = review(api, path)
    assert result["kind"] == "mixed" and not result["disclosure"]["blunt"] and met(result)["knowledge"]


def test_a_case_without_an_authored_result_has_no_results_visit():
    from backend.results_visit import ResultsVisit
    # A teacher-built case has no imaging result, so there is no news to break.
    assert not ResultsVisit().available("custom-demo")
    assert all(ResultsVisit().available(case_id) for case_id in ("wrist-fall", "ankle-twist", "shoulder-overhead"))


@pytest.mark.parametrize("case_id", sorted(RESULTS))
def test_the_patient_never_states_the_result_before_hearing_it(case_id):
    data = RESULTS[case_id]
    before = [line for key in ("waiting", "setting", "perception", "invitation", "warned") for line in data["lines"][key]]
    distinctive = [term for term in data["jargon"] if len(term) > 4] + [data["report"]["test"].split()[0].lower()]
    for line in before:
        assert not any(term in line.lower() for term in distinctive[:-1]), line
    # Every line the engine can say is authored for this patient.
    for key in ("news_blunt", "news_gentle", "cue", "cue_ignored", "empathy", "concern_again", "strategy_partial",
                "strategy_heard", "summary", "question", "no_more_questions", "listening", "misinformed", "news_after_wrong"):
        assert data["lines"][key], key


@pytest.mark.parametrize(("move", "text"), [
    ("setting", "Would you like anyone to be with you for this?"),
    ("setting", "Is this a good time to go over your results?"),
    ("perception", "What did the other doctor tell you?"),
    ("perception", "Do you know why we did the X-ray?"),
    ("invitation", "Are you happy for me to explain what it shows?"),
    ("invitation", "Shall we go through the results together?"),
    ("warning", "It's not good news, I'm afraid."),
    ("warning", "I have some bad news."),
    ("empathy", "Are you okay?"),
    ("empathy", "I know this isn't what you wanted to hear."),
    ("empathy", "That's a lot to take in."),
    ("empathy", "What worries you most?"),
    ("summary", "Do you understand?"),
    ("summary", "Can you tell me what you'll do next?"),
])
def test_students_own_phrasings_are_recognised(move, text):
    from backend.results_visit import MOVES
    assert MOVES[move].search(text.lower())


@pytest.mark.parametrize("text", ["What happened to your wrist?", "Let me check your notes.", "The weather is nice today."])
def test_ordinary_remarks_are_not_mistaken_for_spikes_steps(text):
    from backend.results_visit import MOVES
    assert not [move for move, pattern in MOVES.items() if pattern.search(text.lower())]
