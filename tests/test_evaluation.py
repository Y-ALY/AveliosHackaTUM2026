import json
from copy import deepcopy

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.dialogue import LocalDialogueAdapter
from backend.dialogue_provider import ChatProvider, InvalidOutput
from backend.evaluation_models import EvaluationPayload
from backend.evaluator import grounded_schema, transcript_lines, validate_evidence
from backend.main import create_app


class Model:
    kind = "ollama"
    model = "evaluation-test"
    context_tokens = 8192

    def __init__(self):
        self.calls = []

    def generate(self, system, data, schema, **options):
        assert schema["title"] == "EvaluationPayload"
        assert all(field["minItems"] == field["maxItems"] == 1
                   for field in schema["$defs"]["TeacherFeedbackDraft"]["properties"].values())
        self.calls.append(data)
        transcript = data["consultation_transcript"]
        student = next((i for i, line in enumerate(transcript) if line["speaker"] == "student"), None)
        question = transcript[student]["text"] if student is not None else None
        answer = {
            "cues_analysis": [{"id": cue["id"], "cue_type": cue["cue_type"], "quote": cue["observed_quotes"][0],
                               "status": "missed", "explanation": "The student did not follow up."}
                              for cue in data["defined_cues"]],
            "ice_coverage": {key: {"covered": key == "concerns" and bool(question), "quote": question if key == "concerns" else None}
                             for key in ("ideas", "concerns", "expectations")},
            "jargon_flags": [{"term_used": "oedema", "transcript_index": student, "plain_language_alternative": "swelling"}]
                            if question and "oedema" in question else [],
            "rubric_draft": {key: {"score": 3, "rationale": "Some relevant information was recorded."}
                             for key in ("history_taking", "communication_and_empathy", "examination", "clinical_reasoning")},
            "teacher_feedback_draft": {"what_went_well": ["You asked about worries."], "what_to_improve": ["Explore the patient's goals."]},
        }
        return json.dumps(answer)


def test_presentation_assessment_uses_its_selected_openai_model_once(monkeypatch, tmp_path):
    monkeypatch.setenv("PRESENTATION_MODE", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "demo-test-only")
    monkeypatch.setenv("EVALUATION_MODEL", "demo-assessment")
    monkeypatch.setenv("EVALUATION_URL", "http://127.0.0.1:11434")
    model = Model()

    def completion(provider, path, timeout, body):
        assert provider.endpoint == "https://api.openai.com/v1" and path == "/chat/completions"
        assert body["model"] == "demo-assessment" and body["max_completion_tokens"] == 2800
        system, user = body["messages"]
        schema = body["response_format"]["json_schema"]["schema"]
        output = model.generate(system["content"], json.loads(user["content"]), schema)
        return {"choices": [{"message": {"content": output}}]}

    monkeypatch.setattr(ChatProvider, "_request", completion)
    with TestClient(create_app(teaching_path=tmp_path / "evaluation.db")) as api:
        session = api.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
        base = "/api/v1/sessions/" + session["session_id"]
        work = {"notes": "Wrist pain.", "plan": "", "diagnosis": "", "transcript_refs": []}
        report = api.post(base + "/evaluation", json=work)
        report.raise_for_status()
        assert set(report.json()) == {"cues_analysis", "ice_coverage", "jargon_flags"}
        assert api.post(base + "/evaluation", json=work).json() == report.json()
        assert len(model.calls) == 1


def test_delivered_cues_drafts_and_review_survive_restart(tmp_path):
    model = Model()
    db = tmp_path / "review.db"
    with TestClient(create_app(LocalDialogueAdapter(), teaching_path=db, text_provider=model)) as api:
        case = {
            "patient_name": "Fictional Patient", "age": 38, "title": "Wrist pain", "template_id": "wrist-fall",
            "diagnosis": "Wrist injury", "opening": "I am worried about my shift.", "complaint": "My wrist hurts.",
            "resting_pain": 3, "history": {"medications": "I took a tablet."}, "expected_facts": ["medications"],
            "regional_findings": {"palpate-right-wrist": "Tender on the right."}, "measurements": {},
            "hidden_cues": [
                {"id": "work", "cue_type": "patient", "trigger": "my shift", "expected_follow_up": "Ask about work."},
                {"id": "tablet", "cue_type": "clinical", "trigger": "a tablet", "expected_follow_up": "Ask which tablet."},
            ],
        }
        assert api.post("/api/v1/teaching/cases", json={**case, "hidden_cues": case["hidden_cues"][:1]}).status_code == 422
        assert api.post("/api/v1/teaching/cases", json={**case, "hidden_cues": [case["hidden_cues"][0]] * 2}).status_code == 422
        published = api.post("/api/v1/teaching/cases", json=case)
        assert published.status_code == 201 and "expected_follow_up" not in published.text
        session = api.post("/api/v1/sessions", json={"case_id": published.json()["id"]}).json()
        sid = session["session_id"]
        base = f"/api/v1/sessions/{sid}"
        review = f"/api/v1/teaching/submissions/{sid}"
        assert "hidden_cues" not in session["case"]
        question = "What worries you about the oedema? Have you taken medication?"
        turn = api.post(base + "/utterances", json={"text": question, "intents": [{"topic": "medications"}], "trust_score": 98}).json()
        assert "tablet" in turn["reply"]["text"]
        api.post(base + "/exams", json={"asset": session["case"]["asset"], "action": "regional", "option_id": "palpate-right-wrist"}).raise_for_status()
        work = {"notes": "", "plan": "Rest.", "diagnosis": "Wrist injury", "clinical_reasoning": "Local tenderness favors an injury.",
                "transcript_refs": [{"sequence": 0, "speaker": "patient"}, {"sequence": 1, "speaker": "student"}]}
        assert api.post(base + "/evaluation", json={**work, "transcript_refs": [{"sequence": 200, "speaker": "patient"}]}).status_code == 422
        assert not model.calls
        student = api.post(base + "/evaluation", json=work)
        assert student.status_code == 200
        assert set(student.json()) == {"cues_analysis", "ice_coverage", "jargon_flags"}
        assert [cue["id"] for cue in student.json()["cues_analysis"]] == ["work"]
        assert student.json()["cues_analysis"][0]["quote"] == case["opening"]
        assert student.json()["ice_coverage"]["concerns"] == {"covered": True, "quote": question}
        assert student.json()["jargon_flags"][0]["transcript_index"] == 1
        data, = model.calls
        assert data["student_chart_plan"]["clinical_reasoning"] == work["clinical_reasoning"]
        assert data["physical_exams_performed"][0]["finding"] == "Tender on the right."
        assert "tablet" not in json.dumps(data["defined_cues"]) and turn["reply"]["text"] not in json.dumps(data["consultation_transcript"])
        assert api.post(base + "/utterances", json={"text": "Hello"}).status_code == 409
        assert api.post(base + "/submission", json={**work, "student": "A"}).status_code == 201

    with TestClient(create_app(teaching_path=db)) as api:
        draft = api.post(review + "/evaluation")
        assert draft.status_code == 200 and draft.json()["rubric_draft"]["history_taking"]["score"] == 3
        review_data = api.get(review + "/review").json()
        assert review_data["evaluation"] == draft.json() and review_data["feedback"] is None
        assert review_data["unheard_cues"] == [{"id": "tablet", "cue_type": "clinical", "trigger": "a tablet"}]
        row, = api.get("/api/v1/teaching/submissions").json()
        assert row["evaluation_status"] == "ready"
        assert row["cue_outcomes"] == [{"id": "work", "cue_type": "patient", "trigger": "my shift",
                                       "quote": case["opening"], "status": "missed"}]
        assert api.post(review + "/send").status_code == 409
        api.put(review + "/feedback", json={"went_well": "Teacher's own wording."}).raise_for_status()
        api.post(review + "/send").raise_for_status()
        copy = api.get(f"/api/v1/teaching/reviews/{sid}")
        assert copy.status_code == 200
        assert all(field not in copy.text for field in ("rubric_draft", "teacher_feedback_draft", "expected_follow_up", "unheard_cues"))


def test_late_companion_line_keeps_the_visible_transcript_index():
    session = {"opening": {"text": "Hello."}, "history": [
        {"kind": "dialogue", "sequence": 1, "student_text": "How are you?", "reply": {"text": "Fine."},
         "companion_line": {"text": "She can't sleep."}},
        {"kind": "dialogue", "sequence": 2, "student_text": "What worries you?", "reply": {"text": "Work."}},
    ]}
    refs = [{"sequence": seq, "speaker": speaker} for seq, speaker in [
        (0, "patient"), (1, "student"), (2, "student"), (1, "companion"), (2, "patient"),
    ]]
    assert transcript_lines(session, refs)[3] == {"transcript_index": 3, "speaker": "companion", "text": "She can't sleep."}
    assert [line["speaker"] for line in transcript_lines(session, None)] == ["student", "student"]


def test_output_rejects_wrong_speaker_index_quotes_and_scores():
    data = {"defined_cues": [{"id": "shift", "cue_type": "patient", "trigger": "a shift", "observed_quotes": ["I have a shift."]}],
            "consultation_transcript": [{"speaker": "student", "text": "What worries you about oedema?"},
                                        {"speaker": "patient", "text": "I have a shift."}]}
    result = json.loads(Model().generate("", data, grounded_schema(data)))
    validate_evidence(EvaluationPayload.model_validate(result), data)
    excerpt = EvaluationPayload.model_validate(result)
    excerpt.cues_analysis[0].quote = "a shift"
    validate_evidence(excerpt, data)
    assert excerpt.cues_analysis[0].quote == "I have a shift."
    for key, replacement in [
        ("cues_analysis", []),
        ("cues_analysis", [{**result["cues_analysis"][0], "quote": "Made-up cue."}]),
        ("cues_analysis", [{**result["cues_analysis"][0], "status": "caught"}]),
        ("ice_coverage", {**result["ice_coverage"], "concerns": {"covered": True, "quote": "I have a shift."}}),
        ("jargon_flags", [{**result["jargon_flags"][0], "transcript_index": 1}]),
        ("jargon_flags", [{**result["jargon_flags"][0], "transcript_index": 8}]),
    ]:
        with pytest.raises(InvalidOutput):
            validate_evidence(EvaluationPayload.model_validate({**result, key: replacement}), data)
    for invalid_score in [6, "4", True]:
        bad = deepcopy(result)
        bad["rubric_draft"]["clinical_reasoning"]["score"] = invalid_score
        with pytest.raises(ValidationError):
            EvaluationPayload.model_validate(bad)
    data["consultation_transcript"].append({"speaker": "student", "text": "What will your shift involve?"})
    caught = EvaluationPayload.model_validate(result)
    caught.cues_analysis[0].status = "caught"
    caught.cues_analysis[0].explanation = 'You asked “What worries you about oedema?”.'
    with pytest.raises(InvalidOutput):
        validate_evidence(caught, data)
    caught.cues_analysis[0].explanation = 'You asked “What will your shift involve?”.'
    validate_evidence(caught, data)
    with pytest.raises(ValidationError):
        EvaluationPayload.model_validate({**result, "private_summary": "extra"})
    for bullets in ([], ["   "], ["a" * 2000, "b" * 2000]):
        with pytest.raises(ValidationError):
            EvaluationPayload.model_validate({**result, "teacher_feedback_draft": {
                **result["teacher_feedback_draft"], "what_went_well": bullets,
            }})


def test_evaluation_model_can_run_alongside_authored_dialogue(monkeypatch):
    monkeypatch.setenv("EVALUATION_PROVIDER", "ollama")
    monkeypatch.setenv("EVALUATION_MODEL", "local-evaluator")
    provider = ChatProvider.for_evaluation(ChatProvider("authored", "", ""))
    assert (provider.kind, provider.model, provider.endpoint) == ("ollama", "local-evaluator", "http://127.0.0.1:11434")


def test_model_failure_keeps_the_consultation_available_for_manual_review(tmp_path):
    model = Model()
    model.generate = lambda *args, **kwargs: '{"not_an_evaluation":true}'
    with TestClient(create_app(LocalDialogueAdapter(), teaching_path=tmp_path / "test.db", text_provider=model)) as api:
        session = api.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
        base = "/api/v1/sessions/" + session["session_id"]
        work = {"notes": "Discussed wrist pain.", "plan": "", "diagnosis": "", "transcript_refs": [{"sequence": 0, "speaker": "patient"}]}
        assert api.post(base + "/evaluation", json=work).status_code == 502
        assert api.post(base + "/submission", json={**work, "student": "Demo"}).status_code == 201
        row, = api.get("/api/v1/teaching/submissions").json()
        assert row["evaluation_status"] == "pending" and not row["cue_outcomes"]
        review = "/api/v1/teaching/submissions/" + session["session_id"]
        assert api.put(review + "/feedback", json={"went_well": "Clear summary."}).status_code == 200


def test_prescribing_conversation_credits_understandable_relevant_explanations(tmp_path):
    with TestClient(create_app(teaching_path=tmp_path / "plan.db")) as api:
        encounter = api.post("/api/v1/sessions", json={"case_id": "wrist-fall"}).json()
        base = "/api/v1/sessions/" + encounter["session_id"]
        before_exam = api.post(base + "/utterances", json={"text": "Where does it hurt?", "phase": "plan"})
        assert before_exam.json().get("counseling") is None
        exam = api.post(base + "/exams", json={"action": "regional", "option_id": "palpate-right-wrist",
                                              "asset": encounter["case"]["asset"]})
        exam.raise_for_status()

        def say(text):
            result = api.post(base + "/utterances", json={"text": text, "phase": "plan"})
            result.raise_for_status()
            return result.json()

        off_topic = say("Let's discuss bitcoin and the stock market. " * 12)
        assert off_topic["counseling"]["relevance"] == "unrelated"
        assert "frustrated" in off_topic["reply"]["text"]
        assert not any(off_topic["counseling"][key] for key in ("finding_sequence", "diagnosis", "next_step"))
        technical = say("I suspect a scaphoid fracture.")
        assert technical["counseling"]["unexplained_terms"] == ["scaphoid", "fracture"]
        assert "scaphoid" in technical["reply"]["text"]
        clear = say("It hurt when I pressed your wrist. A small bone by your thumb might be broken. We will arrange an X-ray.")
        assert clear["counseling"] == {"finding_sequence": exam.json()["sequence"], "diagnosis": True, "next_step": True,
                                       "relevance": "related", "unexplained_terms": []}
        wrong = say("Your left ankle hurt when I pressed it. You need an ankle brace.")
        assert wrong["counseling"]["relevance"] == "unrelated"
        assert not wrong["counseling"]["finding_sequence"] and not wrong["counseling"]["next_step"]
        assert not say("We will not arrange an X-ray.")["counseling"]["next_step"]
        assert not say("You should avoid the wrist splint.")["counseling"]["next_step"]
        assert not say("I think your wrist looks fine for breakfast.")["counseling"]["diagnosis"]
        normal = api.post(base + "/utterances", json={"text": "What do you do for work?"}).json()
        assert normal.get("counseling") is None


def test_jargon_checks_meaning_instead_of_a_generic_definition_marker():
    from backend.counseling import unexplained_terms

    assert unexplained_terms("Your scaphoid, which means your elbow, may be injured.") == {
        "scaphoid": "a small bone at the base of the thumb"}
    assert not unexplained_terms("The scaphoid is a small wrist bone. A fracture means a break.")
    assert not unexplained_terms("There is swelling. The ankle seems sore.")
    assert unexplained_terms("Do you have paraesthesia?") == {"paraesthesia": "pins and needles or tingling"}
