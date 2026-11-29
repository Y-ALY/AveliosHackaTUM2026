import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from shutil import copytree
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.casebook import Casebook
from backend.dialogue_provider import ChatProvider, InvalidOutput, ProviderUnavailable
from backend.generated_dialogue import Draft, Evidence, GeneratedDialogue, ShortExamDraft, Verdict
from backend.main import create_app


class StubProvider:
    kind = "ollama"
    model = "test-model"
    context_tokens = 4096

    def __init__(self):
        self.routes = []
        self.drafts = []
        self.short_exams = []
        self.verdicts = []
        self.evidence = []
        self.inputs = []
        self.available = True

    def ready(self):
        return self.available

    def generate(self, system, data, schema, *, timeout, tokens):
        kind = schema["title"]
        self.inputs.append((kind, data))
        if not self.available:
            raise ProviderUnavailable
        outputs = {"Route": self.routes, Draft.__name__: self.drafts, ShortExamDraft.__name__: self.short_exams,
                   Verdict.__name__: self.verdicts, Evidence.__name__: self.evidence}[kind]
        if not outputs:
            raise InvalidOutput("no remaining stub output")
        output = outputs.pop(0)
        if kind == Verdict.__name__ and isinstance(output, dict) and "fact_ids" not in output:
            output = {**output, "fact_ids": list(data["cited_facts"])}
        return json.dumps(output) if isinstance(output, dict) else output


@pytest.fixture
def encounter(monkeypatch, tmp_path):
    provider = StubProvider()
    monkeypatch.setattr(ChatProvider, "from_env", lambda: provider)
    client = TestClient(create_app(teaching_path=tmp_path / "teacher.db"))
    state = client.post("/api/v1/sessions", json={"case_id": "wrist-fall", "case_version": 2}).json()
    path = "/api/v1/sessions/" + state["session_id"]
    return client, provider, path


def request(text, trust=50, **extra):
    return dict(text=text, request_id=str(uuid4()), revision=1, case_version=2, trust_score=trust, **extra)


def draft(reply, ids=(), exam=None):
    return {"reply": reply, "fact_ids": list(ids), "exam_event_id": exam}


def assert_recovery(response):
    assert response.status_code == 200
    turn = response.json()
    assert turn["interpreter"] == "local"
    assert turn["facts_revealed"] == []
    assert turn["exam_event_id"] is None


def audit(supported=True):
    return {"verdict": "accept", "issue": ""} if supported else {"verdict": "reject", "issue": "Unsupported clinical claim"}


def test_history_reply_without_an_exam_citation_is_validated(encounter):
    client, provider, path = encounter
    provider.drafts.append({"reply": "I fell on my right hand.", "fact_ids": ["mechanism"]})
    provider.verdicts.append({"verdict": "accept", "fact_ids": ["mechanism"]})
    turn = client.post(path + "/utterances", json=request("Which hand did you land on?")).json()
    assert turn["interpreter"] == "generated"
    assert turn["facts_revealed"] == ["mechanism"]
    assert turn["exam_event_id"] is None


def ask(client, state, text, **kwargs):
    return client.post(f"/api/v1/sessions/{state['session_id']}/utterances",
                       json={**request(text, **kwargs), "case_version": state["case"]["version"]})


@pytest.fixture
def routed_encounter(monkeypatch, tmp_path):
    provider = StubProvider()
    monkeypatch.setattr("backend.main.GeneratedDialogue",
                        lambda model, **options: GeneratedDialogue(model, direct_provider=provider))
    client = TestClient(create_app(teaching_path=tmp_path / "teacher.db", text_provider=provider))
    state = client.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
    return client, provider, "/api/v1/sessions/" + state["session_id"]


@pytest.mark.parametrize("text", ["What seems to be the problem today.", "What brings you in?", "What’s the issue?"])
def test_opening_uses_only_the_eligible_patient_complaint(routed_encounter, text):
    client, provider, path = routed_encounter
    provider.routes.extend([{"requested_facts": ['chief_complaint']}])
    provider.drafts.append(draft("My wrist hurts.", ["chief_complaint"]))
    result = client.post(path + "/utterances", json=request(text))
    assert result.status_code == 200
    assert result.json()["interpreter"] == "generated"
    assert result.json()["facts_revealed"] == ["chief_complaint"]
    assert len(provider.inputs) == 2
    assert provider.inputs[1][1]["facts"] == {"chief_complaint": "My wrist hurts."}


@pytest.mark.parametrize("follow_up", ["why", "What's the reason?"])
def test_reason_after_opening_uses_only_that_encounters_dialogue(routed_encounter, follow_up):
    client, provider, path = routed_encounter
    opening = "What made you decide to come in today?"
    provider.routes.append({"requested_facts": ["chief_complaint"]})
    provider.drafts.extend([draft("My wrist hurts.", ["chief_complaint"]),
                            draft("I slipped on wet steps.", ["mechanism"])])
    provider.verdicts.append(audit())
    assert client.post(path + "/utterances", json=request(opening)).json()["facts_revealed"] == ["chief_complaint"]
    follow_up_turn = client.post(path + "/utterances", json=request(follow_up)).json()
    assert follow_up_turn["reply"]["text"] == "I slipped on wet steps."
    assert follow_up_turn["facts_revealed"] == ["mechanism"]
    assert follow_up_turn["student_text"] == follow_up
    exchange = {"learner": opening, "patient": "My wrist hurts.", "fact_ids": ["chief_complaint"]}
    for _, data in provider.inputs[-2:]:
        assert data["learner"] == "What caused the symptom you just mentioned?"
        assert data["recent_dialogue"] == [exchange]
    assert set(provider.inputs[-2][1]["facts"]) == {"mechanism"}

    provider.routes.append({"requested_facts": ["mechanism"]})
    provider.drafts.append(draft("My right hand.", ["mechanism"]))
    provider.verdicts.append(audit())
    assert client.post(path + "/utterances", json=request("Which hand was that?")).json()["facts_revealed"] == ["mechanism"]
    for _, data in provider.inputs[-3:]:
        assert data["recent_dialogue"] == [exchange, {
            "learner": follow_up, "patient": "I slipped on wet steps.", "fact_ids": ["mechanism"],
        }]

    state = client.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
    assert ask(client, state, follow_up).json()["reply"]["text"] == "What are you asking about?"
    provider.routes.append({"requested_facts": [None]})
    provider.drafts.append(draft("What do you mean?"))
    provider.verdicts.append(audit())
    assert ask(client, state, "Which hand was that?").json()["facts_revealed"] == []
    assert provider.inputs[-3][1]["recent_dialogue"] == []
    assert provider.inputs[-2][1]["recent_dialogue"] == []


def test_time_follow_up_after_turning_a_key_uses_the_activity_history(routed_encounter):
    client, provider, path = routed_encounter
    provider.routes.append({"requested_facts": ["function"]})
    provider.drafts.extend([
        draft("I could barely turn the front-door key this morning.", ["function"]),
        draft("This morning.", ["function"]),
    ])
    provider.verdicts.extend([audit(), audit()])

    first = client.post(path + "/utterances", json=request("What about when you turn a key?")).json()
    assert first["facts_revealed"] == ["function"]
    reply = client.post(path + "/utterances", json=request("When was that?")).json()
    assert reply["reply"]["text"] == "This morning."
    assert reply["student_text"] == "When was that?"
    assert reply["facts_revealed"] == ["function"]
    assert [kind for kind, _ in provider.inputs] == ["Route", "Draft", "Verdict", "Draft", "Verdict"]
    assert set(provider.inputs[-2][1]["facts"]) == {"function"}
    assert provider.inputs[-2][1]["recent_dialogue"][-1]["patient"] == first["reply"]["text"]


def test_personal_invitation_uses_no_clinical_evidence(routed_encounter):
    client, provider, path = routed_encounter
    provider.routes.append({"requested_facts": []})
    provider.drafts.append(draft("I'd rather keep this about the appointment."))
    provider.verdicts.append(audit())
    turn = client.post(path + "/utterances", json=request("Can I take you out?")).json()
    assert turn["interpreter"] == "generated"
    assert turn["facts_revealed"] == []
    assert provider.inputs[1][1]["facts"] == {}
    assert provider.inputs[1][1]["recorded_exams"] == {}


def test_opening_paraphrase_still_needs_verification(routed_encounter):
    client, provider, path = routed_encounter
    provider.routes.extend([{"requested_facts": ['chief_complaint']}])
    provider.drafts.extend([draft("My wrist aches.", ["chief_complaint"])] * 2)
    provider.verdicts.extend([audit(False)] * 2)
    result = client.post(path + "/utterances", json=request("What seems to be the problem today?"))
    assert_recovery(result)
    assert client.get(path).json()["history"][-1]["interpreter"] == "local"


def test_direct_question_uses_one_eligible_fact_and_retries_with_full_context(routed_encounter):
    client, provider, path = routed_encounter
    provider.routes.extend([{"requested_facts": ['mechanism']}, {"requested_facts": ['timing']}, {"requested_facts": [None]}])
    provider.drafts.extend([
        draft("I landed on my right hand.", ["mechanism"]),
        draft("I'm not sure."),
        draft("It hurt right away.", ["timing"]),
    ])
    provider.verdicts.extend([audit()] * 3)
    direct = client.post(path + "/utterances", json=request("Which hand did you land on."))
    assert direct.json()["facts_revealed"] == ["mechanism"]
    timing = client.post(path + "/utterances", json=request("Did it hurt right away or later?"))
    assert timing.json()["facts_revealed"] == ["timing"]
    first, second, retry = [data for kind, data in provider.inputs if kind == Draft.__name__]
    assert set(first["facts"]) == {"mechanism"}
    assert set(second["facts"]) == {"timing"}
    assert {"timing", "mechanism"} <= retry["facts"].keys()
    assert "alcohol" not in retry["facts"]

    provider.drafts.append(draft("I landed on my right hand. It hurt right away.", ["mechanism", "timing"]))
    provider.verdicts.append(audit())
    compound = client.post(path + "/utterances",
                           json=request("Which hand did you land on? Did it hurt right away or later?"))
    assert compound.json()["facts_revealed"] == ["mechanism", "timing"]
    assert {"mechanism", "timing", "chief_complaint"} <= provider.inputs[-2][1]["facts"].keys()


def test_split_dialogue_keeps_exam_ambiguity_and_gated_facts_on_primary(monkeypatch, tmp_path):
    primary, direct = StubProvider(), StubProvider()
    direct.routes.extend({"requested_facts": [key]} for key in [
        "timing", None, None, "mechanism", "chief_complaint", None, "mechanism",
    ])
    monkeypatch.setattr("backend.main.GeneratedDialogue",
                        lambda provider, **options: GeneratedDialogue(provider, direct_provider=direct))
    app = create_app(teaching_path=tmp_path / "teacher.db", text_provider=primary)
    with TestClient(app) as client:
        state = client.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
        direct.drafts.append(draft("It hurt right away.", ["timing"]))
        direct.verdicts.append(audit())
        assert ask(client, state, "When did the pain start?").json()["facts_revealed"] == ["timing"]
        assert [kind for kind, _ in direct.inputs] == ["Route", "Draft", "Verdict"]
        assert set(direct.inputs[1][1]["facts"]) == {"timing"}
        assert not primary.inputs

        primary.drafts.extend([draft("What do you mean?"), draft("I'd rather leave that for later.")])
        primary.verdicts.extend([audit(), audit()])
        assert ask(client, state, "And what about that?").json()["facts_revealed"] == []
        assert ask(client, state, "How much alcohol do you drink?", trust=30).json()["facts_revealed"] == []
        assert "alcohol" not in primary.inputs[-2][1]["facts"]

        path = f"/api/v1/sessions/{state['session_id']}/exams"
        exam = client.post(path, json={"action": "regional", "option_id": "palpate-right-wrist",
                                       "asset": state["case"]["asset"]}).json()
        primary.short_exams.append({"reply": "Seven out of ten."})
        response = ask(client, state, "How much did that hurt?", exam_event_id=exam["event_id"]).json()
        assert response["exam_event_id"] == exam["event_id"]
        assert response["reply"]["pain_score"] == 7
        assert response["facts_revealed"] == []
        kind, inputs = primary.inputs[-1]
        assert kind == ShortExamDraft.__name__
        assert set(inputs) == {"persona", "pain_out_of_ten"}
        assert inputs["pain_out_of_ten"] == 7
        assert len(direct.inputs) == 5

        primary.short_exams.append({"reply": "Six out of ten."})
        primary.drafts.append(draft("Seven out of ten.", exam=exam["event_id"]))
        primary.verdicts.append(audit())
        corrected = ask(client, state, "How much did it hurt?", exam_event_id=exam["event_id"]).json()
        assert corrected["reply"]["text"] == "Seven out of ten."
        assert corrected["facts_revealed"] == []
        assert [kind for kind, _ in primary.inputs[-3:]] == ["ShortExamDraft", "Draft", "Verdict"]

        primary.short_exams.append({"reply": "It hurt at my right wrist."})
        location = ask(client, state, "Where did it hurt when you pressed?", exam_event_id=exam["event_id"]).json()
        assert location["exam_event_id"] == exam["event_id"]
        assert location["reply"]["pain_score"] == 7
        assert location["facts_revealed"] == []
        assert location["interpreter"] == "generated"
        kind, inputs = primary.inputs[-1]
        assert kind == ShortExamDraft.__name__
        assert set(inputs) == {"persona", "location"}
        assert inputs["location"] == "my right wrist"

        primary.short_exams.append({"reply": "My left wrist."})
        primary.drafts.append(draft("It hurt at my right wrist.", exam=exam["event_id"]))
        primary.verdicts.append(audit())
        corrected_location = ask(client, state, "Where did it hurt when you pressed?",
                                 exam_event_id=exam["event_id"]).json()
        assert corrected_location["reply"]["text"] == "It hurt at my right wrist."
        assert corrected_location["facts_revealed"] == []
        assert [kind for kind, _ in primary.inputs[-3:]] == ["ShortExamDraft", "Draft", "Verdict"]

        direct.drafts.append(draft("I landed on my right hand.", ["mechanism"]))
        direct.verdicts.append(audit())
        history_turn = ask(client, state, "Which hand did you land on?").json()
        assert history_turn["facts_revealed"] == ["mechanism"]
        assert history_turn["exam_event_id"] is None
        assert direct.inputs[-2][1]["recorded_exams"] == {}
        assert len(direct.inputs[-2][1]["recent_dialogue"]) <= 2

        teacher = client.post("/api/v1/teaching/cases", json={
            "patient_name": "Alex Test", "age": 35, "title": "Ankle pain", "template_id": "ankle-twist",
            "diagnosis": "Instructor diagnosis", "opening": "Hello.", "complaint": "My ankle hurts.",
            "style": "reserved", "personality": "Quiet.", "resting_pain": 2,
            "history": {"mechanism": "I slipped on a ladder."}, "expected_facts": ["mechanism"],
            "disclosure_thresholds": {"mechanism": 70}, "regional_findings": {}, "measurements": {},
        }).json()
        alex = client.post("/api/v1/sessions", json={"case_id": teacher["id"]}).json()
        direct.drafts.append(draft("My ankle hurts.", ["chief_complaint"]))
        assert ask(client, alex, "What brings you in?").json()["facts_revealed"] == ["chief_complaint"]
        primary.drafts.append(draft("I'd rather leave that for later."))
        primary.verdicts.append(audit())
        withheld = ask(client, alex, "Why?", trust=69).json()
        assert withheld["facts_revealed"] == []
        assert withheld["withheld_facts"] == ["mechanism"]
        assert len(direct.inputs) == 11
        assert "mechanism" not in direct.inputs[-1][1]["available_fact_ids"]
        assert "ladder" not in json.dumps(primary.inputs[-2:])

        direct.drafts.append(draft("I slipped on a ladder.", ["mechanism"]))
        direct.verdicts.append(audit())
        assert ask(client, alex, "How did you fall?", trust=70).json()["facts_revealed"] == ["mechanism"]


@pytest.mark.parametrize("unavailable", [False, True])
def test_split_dialogue_retries_failed_direct_turn_on_primary(monkeypatch, tmp_path, unavailable):
    primary, direct = StubProvider(), StubProvider()
    direct.routes.append({"requested_facts": ["mechanism"]})
    direct.available = not unavailable
    direct.drafts.append(draft("I landed on my right hand.", ["mechanism"]))
    direct.verdicts.append(audit(False))
    primary.drafts.append(draft("I caught myself with my right hand.", ["mechanism"]))
    primary.verdicts.append(audit())
    monkeypatch.setattr("backend.main.GeneratedDialogue",
                        lambda provider, **options: GeneratedDialogue(provider, direct_provider=direct))
    app = create_app(teaching_path=tmp_path / "teacher.db", text_provider=primary)
    with TestClient(app) as client:
        state = client.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
        response = ask(client, state, "Which hand did you land on?")
        assert response.status_code == 200
        turn = response.json()
        assert turn["interpreter"] == "generated"
        assert turn["reply"]["text"] == "I caught myself with my right hand."
        assert turn["facts_revealed"] == ["mechanism"]
        assert {"mechanism", "timing"} <= primary.inputs[0][1]["facts"].keys()
        history = client.get(f"/api/v1/sessions/{state['session_id']}").json()["history"]
        assert history == [turn]


def test_prepare_dialogue_loads_the_model_for_the_next_phase(monkeypatch, tmp_path):
    loaded = []
    monkeypatch.setenv("PATIENT_DIALOGUE_DIRECT_MODEL", "smaller-local")
    monkeypatch.setattr(ChatProvider, "preload", lambda self: loaded.append(self.model))
    provider = ChatProvider("ollama", "http://127.0.0.1:11434", "primary-local")
    with TestClient(create_app(teaching_path=tmp_path / "teacher.db", text_provider=provider)) as client:
        state = client.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
        path = f"/api/v1/sessions/{state['session_id']}"
        assert client.post(path + "/prepare-history").json() == {"queued": False}
        assert client.post(path + "/prepare-exam").json() == {"queued": True}
        assert client.post(path + "/exams", json={"action": "regional", "option_id": "palpate-right-wrist",
                                                 "asset": state["case"]["asset"]}).status_code == 200
        assert client.post(path + "/prepare-history").json() == {"queued": True}
        assert loaded == ["smaller-local", "primary-local", "smaller-local"]


def test_new_case_file_and_older_version_use_the_same_generator(monkeypatch, tmp_path):
    cases_path = tmp_path / "cases"
    copytree(Path(__file__).resolve().parents[1] / "backend" / "cases", cases_path)
    demo = json.loads((cases_path / "wrist-fall" / "v1.json").read_text())
    novel = {**demo, "id": "new-patient", "title": "A different problem", "patient_name": "Kai Reed",
             "personality": "Curt and deliberate.", "history": {"chief_complaint": "My heel hurts.",
             "private_occupation": "I test rockets."}, "overview": ["chief_complaint"], "history_source_ids": {},
             "findings": [], "asides": {}, "instructor_diagnosis": "Private diagnosis marker",
             "disclosure_thresholds": {"private_occupation": 70}, "patient_history": {}}
    case_dir = cases_path / "new-patient"
    case_dir.mkdir()
    (case_dir / "v1.json").write_text(json.dumps(novel))
    monkeypatch.setattr("backend.main.Casebook", lambda _: Casebook(cases_path))
    provider = StubProvider()
    monkeypatch.setattr(ChatProvider, "from_env", lambda: provider)
    with TestClient(create_app(teaching_path=tmp_path / "teacher.db")) as client:
        catalog = client.get("/api/v1/cases").json()
        assert "new-patient" in {item["id"] for item in catalog}
        kai, nora = [client.post("/api/v1/sessions", json={"case_id": key, "case_version": 1}).json()
                     for key in ("new-patient", "wrist-fall")]
        assert kai["dialogue"] == nora["dialogue"] == {"mode": "generated", "provider": "ollama", "model": "test-model"}
        provider.drafts.extend([draft("It's my heel.", ["chief_complaint"]),
                                draft("My right wrist hurts.", ["chief_complaint", "location"]),
                                draft("I test rockets.", ["private_occupation"])])
        provider.verdicts.extend([audit()] * 3)
        assert ask(client, kai, "What's acting up?").json()["interpreter"] == "generated"
        assert ask(client, nora, "What hurts?").json()["interpreter"] == "generated"
        assert ask(client, kai, "What do you do at work?", trust=70).json()["facts_revealed"] == ["private_occupation"]
        first, second, third = [data for kind, data in provider.inputs if kind == Draft.__name__]
        assert first["persona"] == ["Curt and deliberate."]
        assert "wry" in second["persona"][0]
        assert "bakery shift" not in json.dumps(second["persona"])
        assert "dreading" not in second["facts"]["function"]
        assert "rockets" not in json.dumps(first)
        assert "Private diagnosis marker" not in json.dumps(provider.inputs)
        assert second["recent_dialogue"] == []
        assert third["recent_dialogue"] == [
            {"learner": "What's acting up?", "patient": "It's my heel.", "fact_ids": ["chief_complaint"]},
        ]


def test_large_case_scans_each_batch_for_evidence(encounter):
    client, provider, _ = encounter
    provider.context_tokens = 1700
    written = "Long backstory about daily tasks. " * 45
    case = client.post("/api/v1/teaching/cases", json={
        "patient_name": "Alex Test", "age": 35, "title": "Elbow pain", "template_id": "ankle-twist",
        "diagnosis": "Private marker", "opening": "Hello.", "complaint": "My elbow hurts.",
        "style": "reserved", "personality": "Quiet and plainspoken.", "resting_pain": 2,
        "history": {"background": written, "social": written, "medications": "I tried naproxen."},
        "expected_facts": ["medications"], "regional_findings": {}, "measurements": {},
    }).json()
    state = client.post("/api/v1/sessions", json={"case_id": case["id"]}).json()

    def selected(instructions, data, schema, **kwargs):
        if schema["title"] == Evidence.__name__:
            excerpts = ([{"fact_id": "medications", "quote": "I tried naproxen."}]
                        if "medications" in data["facts"] else [])
            provider.evidence.append({"excerpts": excerpts})
        return original(instructions, data, schema, **kwargs)

    original = provider.generate
    provider.generate = selected
    provider.drafts.append(draft("I took naproxen.", ["medications"]))
    provider.verdicts.append(audit())
    result = ask(client, state, "Did you try anything from the medicine cabinet?")
    assert result.status_code == 200, result.text
    assert result.json()["facts_revealed"] == ["medications"]
    batches = [data for kind, data in provider.inputs if kind == Evidence.__name__]
    assert len(batches) > 1
    assert {key for batch in batches for key in batch["facts"]} == {
        "chief_complaint", "identity", "background", "social", "medications",
    }
    assert provider.inputs[-2][1]["facts"] == {"medications": "I tried naproxen."}
    assert "Quiet and plainspoken." in provider.inputs[-2][1]["persona"]


def test_generation_uses_trust_and_only_eligible_encounter_context(encounter):
    client, provider, path = encounter
    provider.drafts.extend([
        draft("I'm worried about getting through tomorrow's shift.", ["concern"]),
        draft("I'd rather keep that to myself for now."),
        draft("It was my right.", ["mechanism"]),
    ])
    provider.verdicts.extend([audit()] * 3)
    for score, text in [(55, "What's on your mind?"), (54, "Earlier you said you feared missing work."),
                        (50, "Which one took the impact?")]:
        response = client.post(path + "/utterances", json=request(text, score))
        assert response.status_code == 200, response.text
    first, second, third = [data for kind, data in provider.inputs if kind == Draft.__name__]
    assert first["facts"]["concern"]
    assert "concern" not in second["facts"]
    assert "household" not in second["facts"] and "substances" not in second["facts"]
    assert "dreading" not in second["facts"]["function"]
    assert "scaphoid" not in json.dumps(second).lower()
    assert "shift" not in json.dumps(second["recent_dialogue"])
    assert "Earlier you said" not in json.dumps(third["recent_dialogue"])
    assert third["learner"] == "Which one took the impact?"
    assert third["facts"]["timing"] and third["facts"]["function"]
    turns = client.get(path).json()["history"]
    assert [turn["sequence"] for turn in turns] == [1, 2, 3]
    assert [turn["facts_revealed"] for turn in turns] == [["concern"], [], ["mechanism"]]
    assert turns[0]["trust_at_disclosure"] == 55


def test_paired_wrist_generated_dialogue_uses_mayas_card_and_shared_gates(encounter):
    client, provider, nora = encounter
    state = client.post("/api/v1/sessions", json={"case_id": "wrist-fall-maya"}).json()
    maya = "/api/v1/sessions/" + state["session_id"]
    invitation = "Is there anything else you'd like me to know?"
    nora_open = client.post(nora + "/utterances", json=request(invitation)).json()
    maya_open = client.post(maya + "/utterances", json=request(invitation)).json()
    assert nora_open["facts_revealed"] == []
    assert maya_open["facts_revealed"] == ["mechanism"]
    assert provider.inputs == []

    provider.drafts += [
        draft("It's my right wrist, mostly along the thumb side.", ["location"]),
        draft("It's over here by my thumb, on my right wrist.", ["location"]),
    ]
    provider.verdicts += [audit(), audit()]
    for path in (nora, maya):
        turn = client.post(path + "/utterances", json=request("Where does it hurt?")).json()
        assert turn["interpreter"] == "generated"
        assert turn["facts_revealed"] == ["location"]
    nora_input, maya_input = [data for kind, data in provider.inputs if kind == Draft.__name__]
    assert "wry" in nora_input["persona"][0]
    assert "candid" in maya_input["persona"][0]
    assert nora_input["facts"].keys() == maya_input["facts"].keys()
    assert "household" not in maya_input["facts"] and "concern" not in maya_input["facts"]
    assert "Nora" not in json.dumps(maya_input)
    assert "wet steps" not in json.dumps(nora_input["recent_dialogue"])
    assert "wet steps" in json.dumps(maya_input["recent_dialogue"])


@pytest.mark.parametrize(("output", "verdict"), [
    ('{"reply":', None),
    (draft("I live with my sister.", ["household"]), None),
    (draft("It hurt right away."), None),
    (draft("I landed on my left hand.", ["mechanism"]), None),
    (draft("Honestly, closer to an eight out of ten.", ["rest"]), None),
    (draft("It goes up to my arm.", ["radiation"]), False),
    (draft("It took a few hours before I felt it.", ["timing"]), False),
    (draft("I've got pins and needles now.", ["sensation"]), None),
    (draft("I had some ibuprofen last night.", ["medications"]), False),
    (draft("The wet steps. I caught it with my right hand.", ["mechanism"]), False),
    (draft("I had 250mg of paracetamol.", ["medications"]), None),
    (draft("I landed right on my palm.", ["mechanism"]), None),
    (draft("I could barely turn the key this morning. It feels stiff now.", ["function"]), None),
    (draft("I can turn the front-door key now.", ["function"]), None),
    (draft("I landed on my right wrist.", ["mechanism", "location"]), None),
    (draft("A sprain on the thumb side of my right wrist.", ["location"]), None),
    (draft("I didn't feel pain when it was touched.", ["rest"]), None),
    (draft("That press hurt.", exam=str(uuid4())), None),
    (draft("It hurt right away.", ["timing"]), "malformed"),
])
def test_rejected_drafts_are_replaced_by_idempotent_clarification(encounter, output, verdict):
    client, provider, path = encounter
    body = request("So your left wrist felt tingly after the exam?")
    provider.drafts.append(output)
    if verdict is not None:
        provider.verdicts.append(audit(verdict) if isinstance(verdict, bool) else verdict)
    response = client.post(path + "/utterances", json=body)
    assert_recovery(response)
    assert client.get(path).json()["history"][-1]["interpreter"] == "local"
    provider.drafts.append(draft("I haven't had any tingling.", ["sensation"]))
    provider.verdicts.append(audit())
    assert client.post(path + "/utterances", json=body).json()["sequence"] == 1


def test_provider_failure_and_concurrent_duplicate(encounter):
    client, provider, path = encounter
    body = request("Which palm broke the fall?")
    provider.available = False
    assert client.get("/api/v1/dialogue-health").json()["status"] == "unavailable"
    assert_recovery(client.post(path + "/utterances", json=body))
    assert client.get(path).json()["history"][-1]["interpreter"] == "local"
    provider.available = True
    body = request("Which palm broke the fall?")
    provider.drafts.append(draft("My right hand took it.", ["mechanism"]))
    provider.verdicts.append(audit())
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: client.post(path + "/utterances", json=body), range(2)))
    assert [res.status_code for res in responses] == [200, 200]
    assert responses[0].json() == responses[1].json() == client.get(path).json()["history"][-1]
    assert [kind for kind, _ in provider.inputs] == [Draft.__name__, Draft.__name__, Verdict.__name__]
    assert client.post(path + "/utterances", json={**body, "text": "Different question"}).status_code == 409
    assert client.get("/api/v1/dialogue-health").json()["status"] == "ready"


def test_exhausted_turn_deadline_returns_clarification(encounter, monkeypatch):
    client, provider, path = encounter
    times = iter([0, 0, 10**9])
    monkeypatch.setattr("backend.generated_dialogue.monotonic", lambda: next(times))
    provider.drafts.append(draft("My right hand.", ["mechanism"]))
    response = client.post(path + "/utterances", json=request("Which hand?"))
    assert_recovery(response)
    assert client.get(path).json()["history"][-1]["interpreter"] == "local"


def test_audit_omits_unused_disclosures(encounter):
    client, provider, path = encounter
    provider.drafts.append(draft("My right hand.", ["mechanism", "pain_quality"]))
    provider.verdicts.append({**audit(), "fact_ids": ["mechanism"]})
    response = client.post(path + "/utterances", json=request("Which hand caught you?"))
    assert response.json()["facts_revealed"] == ["mechanism"]


def test_accepted_draft_preserves_indispensable_citation(encounter):
    client, provider, path = encounter
    provider.drafts.append(draft("My wrist hurts after I slipped and landed on my hand.",
                                 ["chief_complaint", "mechanism", "pain_quality"]))
    provider.verdicts.append({**audit(), "fact_ids": ["chief_complaint"]})
    response = client.post(path + "/utterances", json=request("Tell me how the injury happened."))
    assert response.status_code == 200, response.text
    assert response.json()["facts_revealed"] == ["chief_complaint", "mechanism"]


def test_auditor_can_repair_an_omitted_citation_using_eligible_facts(encounter):
    client, provider, path = encounter
    provider.drafts.append(draft("My wrist hurts after I slipped yesterday.", ["chief_complaint", "mechanism"]))
    provider.verdicts.append({**audit(), "fact_ids": ["chief_complaint", "mechanism", "timing"]})
    result = client.post(path + "/utterances", json=request("Why are you here?"))
    assert result.status_code == 200, result.text
    assert result.json()["facts_revealed"] == ["chief_complaint", "mechanism", "timing"]
    assert {"concern", "household"}.isdisjoint(provider.inputs[-1][1]["repair_facts"])


def test_exam_context_uses_the_record_and_honors_explicit_reference(encounter):
    client, provider, path = encounter
    asset = client.get(path).json()["case"]["asset"]
    provider.drafts.append(draft("You haven't pressed it yet."))
    provider.verdicts.append(audit())
    assert client.post(path + "/utterances", json=request("How did it feel when I pressed?")).status_code == 200
    events = [client.post(path + "/exams", json={
        "action": "regional", "option_id": f"palpate-{side}-wrist", "asset": asset,
    }).json() for side in ("right", "left")]
    event_id = events[0]["event_id"]
    provider.drafts.extend([draft("About a seven out of ten.", exam=event_id),
                           draft("It still felt like a seven.", exam=event_id),
                           draft("Which time do you mean?")])
    provider.verdicts.extend([audit()] * 3)
    result = client.post(path + "/utterances", json=request("How much did that hurt?", exam_event_id=event_id))
    assert result.status_code == 200, result.text
    assert result.json()["exam_event_id"] == event_id
    assert result.json()["reply"]["pain_score"] == 7
    assert set(provider.inputs[2][1]["recorded_exams"]) == {event_id}
    assert provider.inputs[2][1]["recent_dialogue"] == []
    recall = client.post(path + "/utterances", json=request("How much did that hurt?"))
    assert recall.json()["exam_event_id"] == event_id
    assert set(provider.inputs[4][1]["recorded_exams"]) == {event_id}
    # Two matching left-wrist events require clarification.
    client.post(path + "/exams", json={"action": "regional", "option_id": "palpate-left-wrist", "asset": asset})
    result = client.post(path + "/utterances", json=request("How did the left wrist feel when you pressed?"))
    assert result.status_code == 200
    assert provider.inputs[6][1]["recorded_exams"] == {}
    assert provider.inputs[6][1]["exam_hint"]
    provider.drafts.append(draft("It was a seven when I press there.", exam=event_id))
    result = client.post(path + "/utterances", json=request("How much did it hurt?", exam_event_id=event_id))
    assert_recovery(result)


def test_rewrites_a_rejected_draft_without_saving_it(encounter):
    client, provider, path = encounter
    provider.drafts.extend([
        draft("I landed on my left hand.", ["mechanism"]),
        draft("I slipped and caught myself with my right hand.", ["mechanism"]),
    ])
    provider.verdicts.append(audit())
    body = request("Why does your wrist hurt?")
    response = client.post(path + "/utterances", json=body)
    assert response.status_code == 200
    assert response.json()["reply"]["text"] == "I slipped and caught myself with my right hand."
    assert len(client.get(path).json()["history"]) == 1
    assert provider.inputs[1][1]["revision_hint"]
    assert "left hand" not in json.dumps(provider.inputs[1][1])
    assert client.post(path + "/utterances", json=body).json() == response.json()


def test_auto_detects_local_qwen_without_overriding_explicit_provider(monkeypatch):
    for key in ("PROVIDER", "URL", "MODEL", "API_KEY"):
        monkeypatch.delenv(f"PATIENT_DIALOGUE_{key}", raising=False)
    monkeypatch.setattr(ChatProvider, "ready", lambda provider: provider.model == "qwen3-4b-instruct")
    assert ChatProvider.from_env() == ChatProvider(
        "openai-compatible", "http://127.0.0.1:8080/v1", "qwen3-4b-instruct",
    )
    monkeypatch.setenv("PATIENT_DIALOGUE_PROVIDER", "authored")
    assert ChatProvider.from_env().kind == "authored"
