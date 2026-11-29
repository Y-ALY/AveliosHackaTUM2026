import hashlib
import io
import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import numpy as np
import pytest
import trimesh

from backend.conversation import line_options

API = "/api/v1"
CASE_DATA = Path(__file__).resolve().parents[1] / "backend/cases"
RIGHT_WRIST = (-.314, .894, False)
NEARBY_WRIST = (-.342, .897, False)
LEFT_WRIST = (.315, .894, False)
TORSO = (0, 1.18, True)
RIGHT_EXTENSION = (-.320, .933, True)
LEFT_EXTENSION = (.320, .933, True)


@pytest.fixture(scope="session")
def assets(client):
    response = client.get("/assets/manifest.json")
    response.raise_for_status()
    result = {}
    for item in response.json()["assets"]:
        glb = client.get(item["url"])
        glb.raise_for_status()
        assert glb.content[:4] == b"glTF"
        assert hashlib.sha256(glb.content).hexdigest() == item["sha256"]
        scene = trimesh.load_scene(io.BytesIO(glb.content), file_type="glb", process=False)
        if item["version"] == 1:
            result[item["id"]] = (item, scene)
    return result


@pytest.fixture(scope="session")
def asset(assets):
    return assets["adult-exam"]


@pytest.fixture
def wrist(client):
    return start(client, "wrist-fall")


def start(client, case_id):
    response = client.post(f"{API}/sessions", json={"case_id": case_id, "case_version": 1})
    assert response.status_code == 201, response.text
    return response.json()


def path(session):
    return f"{API}/sessions/{session['session_id']}"


def ask(client, session, text, exam_event_id=None, *, trust_score=None):
    question = {"text": text}
    if exam_event_id is not None:
        question["exam_event_id"] = exam_event_id
    if trust_score is not None:
        question["trust_score"] = trust_score
    response = client.post(path(session) + "/utterances", json=question)
    assert response.status_code == 200, response.text
    assert response.headers["Server-Timing"].startswith("app;dur=")
    return response.json()


def cast(scene, x, y, front):
    """Intersect an axis-aligned ray with the nearest exported world-space triangle."""
    hits = []
    for node in scene.graph.nodes_geometry:
        transform, geometry = scene.graph[node]
        mesh = scene.geometry[geometry]
        vertices = trimesh.transform_points(mesh.vertices, transform)
        a, b, c = np.transpose(vertices[mesh.faces], (1, 0, 2))
        ab, ac = b - a, c - a
        determinant = ab[:, 0] * ac[:, 1] - ab[:, 1] * ac[:, 0]
        valid = np.abs(determinant) > 1e-12
        dx, dy = x - a[:, 0], y - a[:, 1]
        u = np.divide(dx * ac[:, 1] - dy * ac[:, 0], determinant, out=np.zeros_like(dx), where=valid)
        v = np.divide(ab[:, 0] * dy - ab[:, 1] * dx, determinant, out=np.zeros_like(dy), where=valid)
        intersects = valid & (u >= 0) & (v >= 0) & (u + v <= 1)
        z = a[intersects, 2] + u[intersects] * ab[intersects, 2] + v[intersects] * ac[intersects, 2]
        hits.extend((value, node) for value in z.tolist())
    if hits:
        depth, node = (max if front else min)(hits)
        return node, [x, y, depth]
    return None


def exam_payload(session, asset, target, maneuver=None):
    node, point = cast(asset[1], *target)
    payload = {"node": node, "point": point, "asset": session["case"]["asset"], "action": "palpation"}
    if maneuver:
        payload.update(action="movement", maneuver=maneuver)
    return payload


def touch(client, session, asset, target, maneuver=None):
    response = client.post(path(session) + "/exams", json=exam_payload(session, asset, target, maneuver))
    assert response.status_code == 200, response.text
    assert "Server-Timing" in response.headers
    return response.json()


def test_questions_only_and_broad_opening(client, wrist):
    assert wrist["opening"]["text"] == "Hello."
    overview = ask(client, wrist, "What brings you in today?")
    assert overview["reply"]["text"] == "My wrist hurts."
    assert overview["facts_revealed"] == ["chief_complaint"]
    mechanism = ask(client, wrist, "Could you tell me what happened?")
    assert "wet steps" in mechanism["reply"]["text"]
    assert mechanism["facts_revealed"] == ["mechanism"]
    for question, expected in [
        ("When did it start?", "yesterday evening"),
        ("How did it happen?", "wet steps"),
        ("Where exactly?", "thumb side"),
        ("Does it hurt when you move it?", "much sharper"),
        ("What makes it feel better?", "ice pack"),
        ("What is your pain at rest?", "three out of ten"),
        ("Any medications?", "paracetamol"),
        ("Allergies?", "No allergies that I know of"),
        ("Where do you work?", "bakery"),
        ("Did you hit your head?", "didn't hit my head"),
        ("Are your fingers numb?", "No numbness"),
    ]:
        assert expected in ask(client, wrist, question)["reply"]["text"]
    state = client.get(path(wrist)).json()
    assert all(turn["kind"] == "dialogue" for turn in state["history"])


@pytest.mark.parametrize(("question", "response"), [
    ("How are you doing today?", "thanks"),
    ("It's raining outside today.", "weather"),
    ("I'm sorry to hear that.", "not much fun"),
    ("Where did you grow up?", "why do you ask"),
    ("When do you go on holiday?", "why do you ask"),
    ("Have you seen my phone?", "what do you mean"),
    ("When do you start work?", "schedule"),
    ("Can I examine your wrist?", "that's fine"),
    ("How much does ibuprofen cost?", "no idea"),
    ("You have allergies and took paracetamol.", "mm-hm"),
])
def test_conversation_does_not_disclose_history_in_either_interpreter(client, wrist, question, response):
    local = ask(client, wrist, question, trust_score=80)
    # A fresh encounter, because a repeated remark gets the patient's next variant.
    fresh = start(client, "wrist-fall")
    voice = client.post(path(fresh) + "/utterances", json={
        "text": question, "intents": [{"topic": "uncertain"}], "trust_score": 80,
    }).json()
    for turn in (local, voice):
        assert response in turn["reply"]["text"].lower()
        assert not turn["facts_revealed"]


def test_voice_cannot_add_history_to_small_talk_or_a_single_opening(client, wrist):
    for text, expected in [("Nice weather today, isn't it?", []), ("What brings you in?", ["chief_complaint"])]:
        response = client.post(path(wrist) + "/utterances", json={
            "text": text, "intents": [{"topic": key} for key in ("timing", "location", "social")],
            "trust_score": 80,
        })
        assert response.json()["facts_revealed"] == expected


def test_work_and_hobbies_are_disclosed_separately(client, wrist):
    work = ask(client, wrist, "Where do you work?", trust_score=80)
    assert work["reply"]["text"] == "I work at a bakery."
    assert work["facts_revealed"] == ["social"]
    hobby = ask(client, wrist, "Do you have any hobbies?", trust_score=80)
    assert hobby["reply"]["text"] == "I go cycling now and then."
    assert hobby["facts_revealed"] == ["hobbies"]


def test_sensitive_habits_can_be_asked_about_without_disclosing_other_habits(client, wrist):
    reply = ask(client, wrist, "Do you smoke or drink alcohol?", trust_score=65)
    assert reply["facts_revealed"] == ["smoking", "alcohol"]
    assert "recreational" not in reply["reply"]["text"]


def test_long_and_short_turns_cover_each_question(client, wrist):
    short = ask(client, wrist, "When? Where? How bad?")
    long = ask(
        client, wrist,
        "I want to get a sense of this. When did it start, and where does it hurt, "
        "and how bad is it at rest? Are your fingers numb? What do you do for a living "
        "and do you have any allergies? Have you taken any medication?",
    )
    assert short["reply"]["pain_score"] == long["reply"]["pain_score"] == 3
    for phrase in ("yesterday", "thumb side", "three out of ten"):
        assert phrase in short["reply"]["text"] and phrase in long["reply"]["text"]
    for phrase in ("No numbness", "bakery", "No allergies that I know of", "paracetamol"):
        assert phrase in long["reply"]["text"]


def test_spoken_prefaces_and_transcript_line_breaks(client, wrist):
    turn = ask(client, wrist, "Okay how'd it happen\nWhat side\nPain?")
    assert "wet steps" in turn["reply"]["text"]
    assert "right wrist" in turn["reply"]["text"]
    assert turn["reply"]["pain_score"] == 3


@pytest.mark.parametrize(("case_id", "question", "fact"), [
    ("wrist-fall", "What part of your wrist is hurting now, Nora?", "location"),
    ("ankle-twist", "What do you think helps now, Lena?", "relief"),
    ("wrist-fall", "Was there anything else you took right now that may have helped with your pain?", "medications"),
    ("wrist-fall", "What else did you take for the pain?", "medications"),
    ("wrist-fall", "Did anything you took help your pain?", "medications"),
    ("wrist-fall", "If there's anything else that might be bothering you, I'd like to know about it. "
                   "Can you tell me a bit more about how the pain began?", "mechanism"),
    ("wrist-fall", "How did your pain first start?", "mechanism"),
    ("wrist-fall", "How did it start?", "mechanism"),
    ("wrist-fall", "When did your pain begin?", "timing"),
])
def test_archived_interview_paraphrases(client, case_id, question, fact):
    session = start(client, case_id)
    turn = client.post(path(session) + "/utterances", json={"text": question, "trust_score": 50}).json()
    authored = client.get(path(session) + "/debrief").json()["facts"]
    assert turn["facts_revealed"] == [fact]
    assert turn["reply"]["text"] == authored[fact]
    assert turn["trust_at_disclosure"] == 50
    assert turn["unconfirmed_topics"] == []


def test_an_invitation_preserves_the_actual_question(client, wrist):
    invitation = "If there's anything else bothering you, let me know. "
    sensitive = ask(client, wrist, invitation + "Do you live alone?", trust_score=50)
    assert sensitive["reply"]["text"] == "I'd rather leave that for later."
    assert sensitive["unconfirmed_topics"] == ["household"]
    assert sensitive["facts_revealed"] == []
    for question in ("Was there anything you took to the clinic?", "Tell me about how the argument began?"):
        unknown = ask(client, wrist, invitation + question, trust_score=50)
        assert unknown["reply"]["text"] in {*line_options("wrist-fall", "unknown"), *line_options("wrist-fall", "confused")}
        assert unknown["unconfirmed_topics"] == [question[:-1].lower()]
        assert unknown["facts_revealed"] == []


@pytest.mark.parametrize(("question", "followup", "topic"), [
    ("Do you live with anyone else, Nora?",
     "You said you'd rather leave it for later. Do you live alone, Nora?", "household"),
    ("Do you currently smoke?",
     "You said you'd rather leave that for later. Do you currently smoke?", "smoking"),
])
def test_quoting_an_earlier_refusal_preserves_the_followup(client, wrist, question, followup, topic):
    first = ask(client, wrist, question, trust_score=50)
    assert first["reply"]["text"] == "I'd rather leave that for later."
    ask(client, wrist, "When did it start?", trust_score=50)

    repeated = ask(client, wrist, followup, trust_score=50)
    assert repeated["reply"]["text"] == line_options("wrist-fall", "refusal")[1]
    assert repeated["facts_revealed"] == []
    assert repeated["trust_at_disclosure"] is None
    assert repeated["unconfirmed_topics"] == [topic]


def test_accepting_a_boundary_preserves_both_questions_and_the_current_gate(client, wrist):
    facts = client.get(path(wrist) + "/debrief").json()["facts"]
    first_refusal, refusal = line_options("wrist-fall", "refusal")[:2]
    assert ask(client, wrist, "Do you live alone?", trust_score=50)["reply"]["text"] == first_refusal
    compound = ask(client, wrist, "We can leave that for later. Do you live alone and when did it start?",
                   trust_score=50)
    assert compound["reply"]["text"] == f"{refusal} {facts['timing']}"
    assert compound["facts_revealed"] == ["timing"]
    assert compound["unconfirmed_topics"] == ["household"]
    assert compound["trust_at_disclosure"] == 50

    accepted = ask(client, wrist, "We can leave that for later.", trust_score=50)
    assert accepted["reply"]["text"] == line_options("wrist-fall", "acknowledge")[0]
    assert accepted["facts_revealed"] == accepted["unconfirmed_topics"] == []
    assert accepted["trust_at_disclosure"] is None

    at_gate = ask(client, wrist, "You said you'd rather leave that for later. Do you live alone?",
                  trust_score=60)
    assert at_gate["reply"]["text"] == facts["household"]
    assert at_gate["facts_revealed"] == ["household"]
    assert at_gate["trust_at_disclosure"] == 60


def test_student_quotation_does_not_establish_a_refusal(client, wrist):
    statements = ["You said you'd rather leave it for later.", "We can leave that for later."]
    for statement, acknowledgment in zip(statements, line_options("wrist-fall", "acknowledge")):
        turn = ask(client, wrist, statement, trust_score=50)
        assert turn["reply"]["text"] == acknowledgment
        assert turn["facts_revealed"] == []
        assert turn["trust_at_disclosure"] is None


def test_exam_first_then_location_and_rating(client, wrist, asset):
    event = touch(client, wrist, asset, RIGHT_WRIST)
    assert event["sequence"] == 1
    assert event["reply"] == {"text": "Ow, right there.", "expression": "wince", "pain_score": 7}
    location = ask(client, wrist, "What did you just press?")
    assert location["exam_event_id"] == event["event_id"]
    assert "my right wrist" in location["reply"]["text"]
    rating = ask(client, wrist, "How much did that hurt?")
    assert rating["exam_event_id"] == event["event_id"]
    assert rating["reply"]["text"] == "About a seven."
    assert ask(client, wrist, "How about sitting still right now?")["reply"]["pain_score"] == 3
    both = ask(
        client, wrist, "How much did that hurt, and how bad is it when you're doing nothing?",
        event["event_id"],
    )
    assert both["exam_event_id"] == event["event_id"] and both["reply"]["pain_score"] is None
    assert all(phrase in both["reply"]["text"] for phrase in ("About a seven.", "three out of ten"))


@pytest.mark.parametrize(("target", "side", "region", "pain"), [
    (RIGHT_WRIST, "right", "wrist", 7),
    (NEARBY_WRIST, "right", "wrist", 0),
    (LEFT_WRIST, "left", "wrist", 0),
    (TORSO, "midline", "torso", 0),
])
def test_palpatable_surfaces(client, wrist, asset, target, side, region, pain):
    event = touch(client, wrist, asset, target)
    assert (event["side"], event["region"], event["reply"]["pain_score"]) == (side, region, pain)
    if target == NEARBY_WRIST or target == TORSO:
        assert event["reply"]["text"] == "I can feel you pressing, but that doesn't hurt."
    elif target == LEFT_WRIST:
        assert event["reply"]["text"] == "That side feels fine. Just pressure."


def test_movement_has_separate_maneuver_and_score(client, wrist, asset):
    right = touch(client, wrist, asset, RIGHT_EXTENSION, "wrist_extension")
    left = touch(client, wrist, asset, LEFT_EXTENSION, "wrist_extension")
    through_hand = touch(client, wrist, asset, RIGHT_WRIST, "wrist_extension")
    assert right["action"] == left["action"] == through_hand["action"] == "movement"
    assert right["maneuver"] == "wrist_extension"
    assert right["reply"]["pain_score"] == through_hand["reply"]["pain_score"] == 6
    assert left["reply"]["pain_score"] == 0
    assert ask(client, wrist, "What was the movement pain score?", right["event_id"])["reply"]["text"] == "About a six."


def test_thinking_topic_switches_and_revisiting(client, wrist, asset):
    first = ask(client, wrist, "Any regular medicines?")
    assert first["reply"]["text"] == "I don't take any regular medication."
    assert first["facts_revealed"] == ["regular_medications"]
    thinking = ask(client, wrist, "I think I might examine the wrist now.")
    assert thinking["reply"]["text"] == "Mm-hm."
    event = touch(client, wrist, asset, RIGHT_WRIST)
    touch(client, wrist, asset, NEARBY_WRIST)
    assert "shift" in ask(client, wrist, "What are you most worried about?")["reply"]["text"]
    again = ask(client, wrist, "What medication have you taken?")
    assert "paracetamol" in again["reply"]["text"]
    assert again["facts_revealed"] == ["medications"]
    earlier = ask(client, wrist, "How much did it hurt when I pressed the thumb side earlier?")
    assert earlier["exam_event_id"] == event["event_id"]
    assert earlier["reply"]["text"] == "About a seven."
    assert ask(client, wrist, "Blood type?")["reply"]["text"] == line_options("wrist-fall", "unknown")[0]


def test_close_exams_and_explicit_event_disambiguation(client, wrist, asset):
    assert "haven't actually examined it" in ask(client, wrist, "How much did that hurt?")["reply"]["text"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        right = pool.submit(touch, client, wrist, asset, RIGHT_WRIST)
        left = pool.submit(touch, client, wrist, asset, LEFT_WRIST)
        events = right.result(), left.result()
    assert {event["sequence"] for event in events} == {2, 3}
    assert len({event["event_id"] for event in events}) == 2
    ambiguous = ask(client, wrist, "How much did that hurt?")
    assert ambiguous["exam_event_id"] is None and "which one" in ambiguous["reply"]["text"].lower()
    for event, pain in zip(events, (7, 0)):
        precise = ask(client, wrist, "How much did that hurt?", event["event_id"])
        assert precise["exam_event_id"] == event["event_id"]
        assert precise["reply"]["pain_score"] == pain
    latest = ask(client, wrist, "How much did the last press hurt?")
    assert latest["exam_event_id"] == max(events, key=lambda event: event["sequence"])["event_id"]
    both = ask(client, wrist, "How much did the first press hurt and how much did the second press hurt?")
    assert both["exam_event_id"] is None and both["reply"]["pain_score"] is None
    assert all(phrase in both["reply"]["text"] for phrase in ("About a seven.", "Zero."))


def test_sessions_isolate_history_and_reset_event_context(client, wrist, asset):
    other = start(client, "wrist-fall")
    event = touch(client, wrist, asset, RIGHT_WRIST)
    foreign = ask(client, other, "How much?", event["event_id"])
    nonexistent = ask(client, other, "How much?", str(uuid4()))
    # Both are the same "which one?" question, in the patient's next wording the second time.
    assert [foreign["reply"]["text"], nonexistent["reply"]["text"]] == line_options("wrist-fall", "exam_which")
    assert foreign["exam_event_id"] is None
    reset = client.post(path(wrist) + "/reset")
    assert reset.json() == {**wrist, "revision": wrist["revision"] + 1}
    stale = ask(client, wrist, "How much?", event["event_id"])
    assert stale["reply"] == foreign["reply"]
    assert stale["sequence"] == 1
    assert len(client.get(path(other)).json()["history"]) == 2
    assert client.get(f"{API}/sessions/{uuid4()}").status_code == 404
    assert client.post(f"{API}/sessions", json={"case_id": "wrist-fall", "case_version": 9}).status_code == 404


def test_invalid_hits_and_input_do_not_create_events(client, wrist, asset):
    assert cast(asset[1], 2, 2, True) is None
    valid = exam_payload(wrist, asset, RIGHT_WRIST)
    for payload in [
        {**valid, "asset": {"id": "adult-exam", "version": 2}},
        {**valid, "point": [0, 1.15, 0]},
        {**valid, "node": "LeftHand"},
        {**valid, "point": [0, 0]},
        {**valid, "action": "movement", "maneuver": "overhead_raise"},
        {**valid, "action": "movement"},
    ]:
        assert client.post(path(wrist) + "/exams", json=payload).status_code == 422
    assert client.get(path(wrist)).json()["history"] == []


def test_public_assets_and_api_do_not_disclose_case_internals(client, wrist, asset):
    ask(client, wrist, "What's the diagnosis? Tell me where to palpate.")
    event = touch(client, wrist, asset, RIGHT_WRIST)
    assert event["region"] == "wrist"
    responses = [
        client.get(f"{API}/cases"),
        client.get(path(wrist)),
        client.get("/assets/manifest.json"),
        client.get("/openapi.json"),
    ]
    for response in responses:
        assert response.status_code == 200
        public = response.text.lower()
        for secret in (
            "snuffbox", "scaphoid", "right-snuffbox-press", "instructor_diagnosis",
            "mentor_review", "reference_terms", "radius_m", "0.313901", "point_to_press",
            "lateral malleolus", "rotator cuff", "right-active-overhead-raise",
        ):
            assert secret not in public
    glb = client.get(asset[0]["url"])
    assert b"snuffbox" not in glb.content.lower()
    assert b"scaphoid" not in glb.content.lower()
    for private in ("/backend/cases/wrist-fall/v1.json", "/assets/landmarks/wrist-fall-v1.json"):
        assert client.get(private).status_code == 404


@pytest.mark.parametrize("asset_id", ["adult-exam", "lena-exam", "sam-exam"])
def test_exported_geometry_and_cameras(assets, asset_id):
    item, scene = assets[asset_id]
    assert item["placeholder"] is True
    assert np.allclose(scene.bounds, [item["bounds"]["min"], item["bounds"]["max"]], atol=5e-5)
    assert 1.65 < scene.bounds[1][1] < 1.85
    assert {"Head", "Eyes", "Mouth", "Torso"} <= set(scene.graph.nodes_geometry)
    for part in ("Hand", "Foot", "Shin", "Forearm", "UpperArm"):
        assert {"Left" + part, "Right" + part} <= set(scene.graph.nodes_geometry)
    assert all(np.isfinite(mesh.vertices).all() and mesh.area > 0 for mesh in scene.geometry.values())
    assert cast(scene, 0, 1.6, True)[0] == "Head"
    assert item["cameras"]["face"]["position"][2] < item["cameras"]["body"]["position"][2]


def test_local_frontend_preflight_and_timing_header(client, wrist):
    origin = "http://localhost:5173"
    endpoint = path(wrist) + "/utterances"
    preflight = client.options(endpoint, headers={
        "Origin": origin, "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type",
    })
    assert preflight.is_success and preflight.headers["Access-Control-Allow-Origin"] == origin
    actual = client.post(endpoint, json={"text": "When?"}, headers={"Origin": origin})
    assert actual.is_success and "Server-Timing" in actual.headers["Access-Control-Expose-Headers"].split(", ")


def test_ankle_twist_bilateral_comparison(client, assets):
    session = start(client, "ankle-twist")
    assert session["case"]["asset"] == {"id": "lena-exam", "version": 1}
    asset = assets["lena-exam"]
    assert session["opening"]["text"] == "Hello."
    assert "foot rolled inward" in ask(client, session, "How did you twist it?")["reply"]["text"]
    assert "I'm limping" in ask(client, session, "Can you put weight on it?")["reply"]["text"]
    assert "pedals" in ask(client, session, "What are you worried about?")["reply"]["text"]
    assert ask(client, session, "How bad is it at rest?")["reply"]["pain_score"] == 2
    left = touch(client, session, asset, (.130, .130, True))
    right = touch(client, session, asset, (-.130, .130, True))
    assert (left["side"], left["region"], left["reply"]["pain_score"]) == ("left", "ankle", 6)
    assert (right["side"], right["region"], right["reply"]["pain_score"]) == ("right", "ankle", 0)
    inversion = touch(client, session, asset, (.13, .115, True), "ankle_inversion")
    assert inversion["reply"]["pain_score"] == 5
    assert ask(client, session, "How much did it hurt when you pressed the outer ankle on the left?")[
        "exam_event_id"
    ] == left["event_id"]


def test_shoulder_differs_at_rest_palpation_and_overhead(client, assets):
    session = start(client, "shoulder-overhead")
    assert session["case"]["asset"] == {"id": "sam-exam", "version": 1}
    asset = assets["sam-exam"]
    assert session["opening"]["text"] == "Hello."
    assert "six weeks" in ask(client, session, "How long has it hurt?")["reply"]["text"]
    assert "library" in ask(client, session, "What do you do for a living?")["reply"]["text"]
    resting = ask(client, session, "How much does it hurt at rest?")
    palpation = touch(client, session, asset, (-.228, 1.365, True))
    right = touch(client, session, asset, (-.207, 1.388, True), "overhead_raise")
    left = touch(client, session, asset, (.207, 1.388, True), "overhead_raise")
    assert [turn["reply"]["pain_score"] for turn in (resting, palpation, right, left)] == [1, 3, 7, 0]
    assert right["region"] == left["region"] == "shoulder"
    assert (right["side"], left["side"]) == ("right", "left")
    assert "sharp catch" in right["reply"]["text"]
    assert ask(client, session, "How much did that hurt?", right["event_id"])["reply"]["text"] == "About a seven."
    mismatched = exam_payload(session, asset, (-.207, 1.388, True))
    mismatched["asset"] = {"id": "adult-exam", "version": 1}
    assert client.post(path(session) + "/exams", json=mismatched).status_code == 422


def regional_exam(client, session, option_id):
    response = client.post(path(session) + "/exams", json={
        "asset": session["case"]["asset"], "action": "regional", "option_id": option_id,
    })
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("case_id", ["wrist-fall", "ankle-twist", "shoulder-overhead"])
def test_menu_only_exposes_choices_and_every_choice_records_an_exam(client, case_id):
    session = start(client, case_id)
    url = path(session)
    case = json.loads((CASE_DATA / case_id / "v1.json").read_text(encoding="utf-8"))
    menu = client.get(url + "/exam-options").json()
    assert set(menu) == {"options"}
    options = menu["options"]
    assert all(set(option) == {"id", "region", "label"} and option["label"] for option in options)
    assert len({option["id"] for option in options}) == len(options)
    counts = Counter(option["region"] for option in options)
    assert set(counts) == {"head", "chest", "abdomen", "arms", "legs"} and min(counts.values()) >= 2
    public = json.dumps(menu).lower()
    for finding in case["findings"]:
        assert all(finding[key].lower() not in public for key in ("id", "reaction_text", "finding", "landmark"))
    assert all(secret not in public for secret in ("scaphoid", "snuffbox", "malleolus", "rotator cuff", "injured"))
    assert client.get(url).json()["history"] == []

    turns = [regional_exam(client, session, option["id"]) for option in options]
    for sequence, turn in enumerate(turns, 1):
        assert (turn["sequence"], turn["kind"]) == (sequence, "exam")
        assert turn["option_id"] == options[sequence - 1]["id"]
        assert turn["action"] != "regional" and turn["region"] and turn["reply"]["text"] and turn["finding"]
    measurements = {turn["vital"]: turn for turn in turns if turn.get("vital")}
    sounds = {turn["sound"]: turn for turn in turns if turn.get("sound")}
    assert set(sounds) == {"heart", "lungs"}
    assert {key: turn["finding"] for key, turn in measurements.items()} == case["measurements"]
    for key, unit in {"pulse": " bpm", "blood_pressure": " mmHg", "oxygen": "%", "temperature": " °C"}.items():
        assert measurements[key]["finding"].endswith(unit)
    for turn in [*measurements.values(), *sounds.values()]:
        assert turn["reply"]["pain_score"] is None and turn["reply"]["text"] != turn["finding"]
    assert client.get(url).json()["history"] == client.get(url + "/debrief").json()["history"] == turns


@pytest.mark.parametrize(("case_id", "option", "target", "maneuver"), [
    ("wrist-fall", "palpate-right-wrist", RIGHT_WRIST, None),
    ("wrist-fall", "palpate-left-wrist", LEFT_WRIST, None),
    ("wrist-fall", "extend-right-wrist", RIGHT_EXTENSION, "wrist_extension"),
    ("ankle-twist", "palpate-left-ankle", (.130, .130, True), None),
    ("ankle-twist", "palpate-right-ankle", (-.130, .130, True), None),
    ("ankle-twist", "invert-left-ankle", (.130, .115, True), "ankle_inversion"),
    ("shoulder-overhead", "palpate-right-shoulder", (-.228, 1.365, True), None),
    ("shoulder-overhead", "raise-right-arm", (-.207, 1.388, True), "overhead_raise"),
])
def test_accessible_exam_matches_calibrated_hit_and_recall(client, assets, case_id, option, target, maneuver):
    session = start(client, case_id)
    hit = touch(client, session, assets[session["case"]["asset"]["id"]], target, maneuver)
    selected = regional_exam(client, session, option)
    assert selected["sequence"] == hit["sequence"] + 1 and selected["event_id"] != hit["event_id"]
    case = json.loads((CASE_DATA / case_id / "v1.json").read_text(encoding="utf-8"))
    authored = next(item for item in case["findings"] if item["option_id"] == option)
    assert selected["finding"] == authored["finding"]
    for field in ("region", "action", "side", "maneuver", "finding", "reply"):
        assert selected[field] == hit[field]
    recalled = ask(client, session, "How much did that hurt?", selected["event_id"])
    assert recalled["exam_event_id"] == selected["event_id"]
    assert recalled["reply"]["pain_score"] == authored["pain_score"]


def test_measurement_recall_preserves_pain_context(client, wrist, asset):
    painful = touch(client, wrist, asset, RIGHT_WRIST)
    temp = regional_exam(client, wrist, "temperature")
    recalled = ask(client, wrist, "How did the last exam feel?")
    assert recalled["exam_event_id"] == temp["event_id"]
    assert recalled["reply"] == temp["reply"] and recalled["reply"]["pain_score"] is None
    bp = regional_exam(client, wrist, "blood-pressure")
    heart = regional_exam(client, wrist, "heart-sounds")
    assert ask(client, wrist, "How did it feel when I checked your blood pressure?")["exam_event_id"] == bp["event_id"]
    assert ask(client, wrist, "How did it feel when I listened to your heart?")["exam_event_id"] == heart["event_id"]
    assert ask(client, wrist, "How much did the last press hurt?")["exam_event_id"] == painful["event_id"]
    assert ask(client, wrist, "How much did it hurt?", painful["event_id"])["reply"]["pain_score"] == 7
    assert ask(client, wrist, "How bad is it at rest?")["reply"]["pain_score"] == 3


def test_invalid_regional_exam_is_atomic(client, wrist):
    url = path(wrist)
    valid = {"asset": wrist["case"]["asset"], "action": "regional", "option_id": "pulse"}
    for change in [
        {"option_id": "unknown"}, {"option_id": "right-snuffbox-press"}, {"option_id": ""},
        {"asset": {"id": "lena-exam", "version": 1}}, {"asset": {"id": "adult-exam", "version": 2}},
        {"node": "Head"}, {"finding": "override"},
    ]:
        assert client.post(url + "/exams", json={**valid, **change}).status_code == 422
    assert client.get(url).json()["history"] == []
    unknown = f"{API}/sessions/{uuid4()}"
    assert client.get(unknown + "/exam-options").status_code == 404
    assert client.post(unknown + "/exams", json=valid).status_code == 404


@pytest.mark.parametrize("case_id", ["wrist-fall", "ankle-twist", "shoulder-overhead"])
def test_each_published_mesh_node_resolves_to_a_region(client, assets, case_id):
    session = start(client, case_id)
    asset = session["case"]["asset"]
    scene = assets[asset["id"]][1]
    for node in scene.graph.nodes_geometry:
        transform, geometry = scene.graph[node]
        point = trimesh.transform_points(scene.geometry[geometry].vertices[:1], transform)[0]
        result = client.post(path(session) + "/exams", json={
            "asset": asset, "action": "palpation", "point": point.tolist(), "node": node,
        })
        assert result.status_code == 200 and result.json()["region"], (node, result.text)


def test_the_debrief_lists_each_authored_aside_once_for_cue_tagging(client):
    session = start(client, "shoulder-overhead")
    asides = client.get(path(session) + "/debrief").json()["asides"]
    assert "It's probably nothing much." in asides
    assert "Shelving is a big part of the job." in asides
    assert len(asides) == len(set(asides))
