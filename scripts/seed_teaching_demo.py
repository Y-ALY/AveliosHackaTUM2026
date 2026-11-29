"""Fill the teacher dashboard with fictional demo data.

Publishes three teacher-authored patient cases and runs fictional students through real consultations
(interview questions, examinations, notes, plan, diagnosis) using the case service's deterministic local
dialogue engine, then submits each one for teacher review. No API keys or network access are needed.

All names and clinical content are fictional demo data.

    npm run seed:teaching -- --reset                                  # any platform
    .venv/Scripts/python.exe scripts/seed_teaching_demo.py            # Windows
    .venv/bin/python scripts/seed_teaching_demo.py                    # macOS / Linux
    ... --reset      replace an existing teaching database
    ... --append-companions   add only the companion examples, preserving existing data
    ... --db PATH    write somewhere else (default: AVELIOS_TEACHING_DB or logs/teaching.sqlite3)

Restart `npm run dev` afterwards if the case service was started before the teacher routes existed.
"""
import argparse
import json
import os
import random
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from backend.dialogue import LocalDialogueAdapter  # noqa: E402
from backend.main import create_app  # noqa: E402

# --- Teacher-authored cases ---------------------------------------------------------------------------------
# template_id picks the 3D model: wrist-fall = Nora's model, ankle-twist = Lena's, shoulder-overhead = Sam's.
CASES = {
    "basketball-ankle": {
        "patient_name": "Lukas Brandt", "nationality": "German", "age": 22, "template_id": "shoulder-overhead",
        "title": "Ankle pain after a basketball landing",
        "diagnosis": "Lateral ankle sprain (anterior talofibular ligament). Ottawa ankle rules negative, so no X-ray needed.",
        "opening": "Hi. Sorry, I'm hobbling a bit.",
        "complaint": "I landed on someone's foot at basketball last night and rolled my right ankle.",
        "style": "talkative",
        "personality": "Chatty university student who plays club basketball and is mostly worried about missing the playoffs.",
        "reassurance_reply": "Okay, good. I was scared I'd snapped something.",
        "resting_pain": 3,
        "history": {
            "mechanism": "I came down from a rebound onto another player's foot and my ankle rolled inwards.",
            "timing": "It happened about eight o'clock last night.",
            "location": "It's on the outside of my right ankle, just in front of the bony bit.",
            "swelling": "It swelled up within an hour, like a golf ball.",
            "function": "I can walk on it, but I'm limping. I managed four steps straight away.",
            "medications": "I took two ibuprofen this morning.",
            "allergies": "No allergies.",
            "concern": "The playoffs are in three weeks and I really don't want to miss them.",
            "hobbies": "Basketball three times a week, and I cycle to university.",
        },
        "expected_facts": ["mechanism", "timing", "location", "swelling", "function", "concern"],
        "regional_findings": {
            "palpate-right-ankle": "Tender just in front of the lateral malleolus. No tenderness along the posterior edge or tip of either malleolus.",
            "invert-right-ankle": "Inversion reproduces the pain on the outside of the ankle.",
            "check-toe-refill": "Capillary refill under two seconds in all toes.",
            "check-toe-sensation": "Normal sensation in all toes.",
        },
        "measurements": {"pulse": "68 bpm", "blood_pressure": "122/76 mmHg", "oxygen": "99%", "temperature": "36.6 °C"},
    },
    "swimmer-shoulder": {
        "patient_name": "Aiko Tanaka", "nationality": "Japanese", "age": 19, "template_id": "ankle-twist",
        "title": "Shoulder pain in a competitive swimmer",
        "diagnosis": "Supraspinatus tendinopathy (rotator cuff overuse) with a painful arc.",
        "opening": "Hello.",
        "complaint": "My right shoulder has been hurting when I swim.",
        "style": "reserved",
        "personality": "Quiet, polite competitive swimmer. Gives short answers unless asked open questions.",
        "reassurance_reply": "Thank you. That helps.",
        "resting_pain": 2,
        "history": {
            "timing": "It started about two months ago, when we increased training.",
            "aggravation": "Freestyle makes it worse, and reaching up to the top shelf.",
            "relief": "Ice and resting for a couple of days helps a bit.",
            "pain_quality": "It's a dull ache, sometimes a sharp catch when I lift my arm.",
            "weakness": "Not really weak, it just hurts.",
            "work_capacity": "I've had to skip some sessions. My coach is not happy.",
            "concern": "I'm worried I'll lose my place on the relay team.",
        },
        "expected_facts": ["timing", "aggravation", "pain_quality", "weakness", "concern"],
        "regional_findings": {
            "raise-right-arm": "Painful arc between about 70 and 120 degrees of abduction. Full range otherwise.",
            "palpate-right-shoulder": "Tender just below the front of the acromion.",
        },
        "measurements": {"pulse": "58 bpm", "blood_pressure": "110/68 mmHg", "oxygen": "99%", "temperature": "36.5 °C"},
    },
    "cycling-wrist": {
        "patient_name": "Fatma Yildiz", "nationality": "Turkish", "age": 58, "template_id": "wrist-fall",
        "title": "Wrist pain after a cycling fall",
        "diagnosis": "Suspected distal radius (Colles) fracture. Needs a wrist X-ray.",
        "opening": "Good morning, doctor.",
        "complaint": "I fell off my bike this morning and my left wrist really hurts.",
        "style": "anxious",
        "personality": "Anxious, talks quickly, worried about looking after her grandchildren.",
        "reassurance_reply": "Thank you, I'm trying to stay calm.",
        "companion": {
            "name": "Cem", "relation": "Husband", "personality": "quiet",
            "observation": {"fact_id": "mechanism", "text": "Her wheel slipped on wet leaves, and she put out her left hand to catch herself."},
        },
        "resting_pain": 6,
        "history": {
            "mechanism": "My wheel slipped on wet leaves and I put my left hand out to stop myself.",
            "timing": "About two hours ago.",
            "swelling": "It swelled up quickly and it looks a bit bent.",
            "head_injury": "No, I didn't hit my head. I was wearing a helmet anyway.",
            "medications": "I take ramipril for blood pressure.",
            "allergies": "I'm allergic to penicillin.",
            "household": "I live with my husband. I look after my two grandchildren after school.",
            "concern": "Who will pick up my grandchildren if I can't use my hand?",
        },
        "expected_facts": ["mechanism", "timing", "swelling", "head_injury", "allergies", "concern"],
        "regional_findings": {
            "palpate-left-wrist": "Marked tenderness and swelling over the distal radius with a visible dinner-fork deformity.",
            "extend-left-wrist": "Unable to extend the wrist because of pain.",
            "check-pupils": "Pupils equal and reactive.",
        },
        "measurements": {"pulse": "92 bpm", "blood_pressure": "148/88 mmHg", "oxygen": "98%", "temperature": "36.8 °C"},
    },
}

# --- Fictional student consultations ------------------------------------------------------------------------
# case: a built-in case id or a key of CASES. days_ago spreads submissions over the past two weeks.
ATTEMPTS = [
    # Long consultations (12+ questions): a full, document-length transcript to review and annotate.
    {"student": "Priya Raman", "case": "wrist-fall", "days_ago": 7,
     "questions": ["Hello, I'm Priya, a third-year medical student. Is it okay if I ask you some questions?",
                   "What brings you in today?", "Can you tell me exactly how it happened?", "When did it happen?",
                   "Where exactly does it hurt?", "Can you point to the worst spot?", "Does the pain spread anywhere?",
                   "How bad is it right now, out of ten?", "What makes it worse?", "Has anything helped?",
                   "Is there any swelling or bruising?", "Any numbness or tingling in your fingers?",
                   "Which hand do you write with?", "What do you do for work?", "Have you taken anything for the pain?",
                   "Do you take any regular medication?", "Do you have any allergies?",
                   "Have you ever injured this wrist before?", "Is there anything you're worried about?",
                   "That sounds really stressful with your shift tomorrow.", "Is there anything else you'd like to tell me?"],
     "exams": ["palpate-right-wrist", "extend-right-wrist", "palpate-left-wrist", "pulse"],
     "notes": "29F, slipped on wet steps yesterday evening, FOOSH right hand. Pain on the thumb side, 3/10 at rest, "
              "worse with extension and grip. Mild swelling overnight, no bruising. No numbness. Right-handed baker. "
              "One paracetamol last night. No regular meds, NKDA. Worried about her shift tomorrow.\n\n"
              "Exam: tender in the anatomical snuffbox, pain on wrist extension. Left wrist normal. Pulse 78.",
     "plan": {"summary": "FOOSH with snuffbox tenderness in a right-handed baker.",
              "differential": "Scaphoid fracture until proven otherwise; distal radius fracture; wrist sprain.",
              "investigations": "Scaphoid series X-ray. If normal but still tender, repeat in 10-14 days or MRI.",
              "management": "Thumb spica splint, regular paracetamol, fit note for work. "
                            "Safety-net: return if numbness or worsening pain."},
     "diagnosis": "Suspected scaphoid fracture"},
    {"student": "Carla Mendes", "case": "shoulder-overhead", "days_ago": 12,
     "questions": ["Hi, I'm Carla. What's been going on with your shoulder?", "When did it start?",
                   "Did anything happen to start it off?", "Where does it hurt?", "Does it go down your arm?",
                   "What kind of pain is it, sharp or dull?", "What makes it worse?", "What helps?",
                   "Does it wake you at night?", "Any fever or feeling unwell?", "Any numbness or weakness?",
                   "Which is your dominant hand?", "What do you do for work?", "What medicines do you take?",
                   "Any allergies?", "How is this affecting your daily life?", "What are you hoping we can do today?"],
     "exams": ["raise-right-arm", "palpate-right-shoulder", "raise-left-arm"],
     "notes": "Gradual right shoulder pain over 6 weeks. Lateral shoulder, sharp catch reaching overhead, aches lying on it. "
              "No fever, no numbness. Right-handed librarian, struggles with top shelves and coats. Ibuprofen once.",
     "plan": {"differential": "Subacromial pain / rotator cuff tendinopathy",
              "management": "Activity modification, physiotherapy, simple analgesia. Review in 6 weeks."},
     "diagnosis": "Rotator cuff tendinopathy"},
    {"student": "Jonas Becker", "case": "ankle-twist", "days_ago": 10,
     "questions": ["Hello, my name is Jonas. What happened to your ankle?", "When did this happen?",
                   "Where does it hurt the most?", "Is it swollen?", "Could you walk straight afterwards?",
                   "What makes it worse?", "Have you taken anything for it?", "Any allergies?",
                   "Do you play any sports?", "Any numbness in your foot?", "Has this happened before?",
                   "What worries you about it?"],
     "exams": ["palpate-left-ankle", "invert-left-ankle", "check-toe-sensation"],
     "notes": "Inversion injury stepping off a curb. Lateral ankle pain and swelling. Walked with a limp afterwards.",
     "plan": {"differential": "Lateral ankle sprain", "investigations": "Ottawa rules negative, no X-ray.",
              "management": "RICE, analgesia, early weight bearing, physio if slow to recover."},
     "diagnosis": "Lateral ankle sprain"},
    # Very short: one question and no examination.
    {"student": "Marek Novak", "case": "ankle-twist", "days_ago": 0.2,
     "questions": ["Is it broken?"],
     "exams": [],
     "notes": "",
     "plan": {},
     "diagnosis": "Broken ankle"},
    # Lea improves over three attempts.
    {"student": "Lea Hoffmann", "case": "wrist-fall", "days_ago": 13,
     "questions": ["What happened?", "Does it hurt?"],
     "exams": ["palpate-right-wrist"],
     "notes": "Fell yesterday. Right wrist pain.",
     "plan": {"management": "Painkillers and rest."},
     "diagnosis": "Wrist sprain"},
    {"student": "Lea Hoffmann", "case": "ankle-twist", "days_ago": 8,
     "questions": ["How did you hurt your ankle?", "When did it happen?", "Where exactly does it hurt?",
                   "Is there any swelling?", "Can you walk on it?", "Do you take any medication?"],
     "exams": ["palpate-left-ankle", "palpate-right-ankle", "invert-left-ankle", "check-toe-refill"],
     "notes": "Twisted ankle stepping off a curb. Lateral pain, swelling. Able to walk with a limp.",
     "plan": {"summary": "Inversion injury of the ankle.", "differential": "Lateral ankle sprain",
              "management": "RICE, analgesia, early mobilisation. Return if unable to bear weight."},
     "diagnosis": "Lateral ankle sprain"},
    {"student": "Lea Hoffmann", "case": "cycling-wrist", "days_ago": 2,
     "questions": ["Hello, I'm Lea, one of the medical students. What brings you in today?", "How did you fall?",
                   "When did this happen?", "Is there any swelling?", "Did you hit your head?", "Do you have any allergies?",
                   "Do you take any medication?", "What worries you most about this?"],
     "exams": ["palpate-left-wrist", "extend-left-wrist", "check-pupils"],
     "notes": "FOOSH off bike 2 h ago. Swelling, deformity. No head injury (helmet). Penicillin allergy. Ramipril. "
              "Worried about caring for grandchildren.",
     "plan": {"summary": "58-year-old with FOOSH, deformity of the left wrist.",
              "differential": "Distal radius fracture (Colles)", "investigations": "X-ray left wrist, two views.",
              "management": "Splint, analgesia, fracture clinic. Discuss help with childcare."},
     "diagnosis": "Distal radius fracture (Colles)"},
    # Amira is consistently thorough.
    {"student": "Amira Haddad", "case": "wrist-fall", "days_ago": 11,
     "questions": ["Hello, I'm Amira. What brings you in?", "What were you doing just before you put your hand out?",
                   "When did it happen?", "Which hand do you write with?", "What do you do for work?",
                   "Do you have any allergies?", "Do you take any medication?", "Any numbness or tingling?",
                   "What worries you most about your wrist now?"],
     "exams": ["palpate-right-wrist", "extend-right-wrist", "palpate-left-wrist"],
     "notes": "Fall on wet steps, right hand out. Right-handed baker, worried about tomorrow's shift. "
              "Paracetamol last night. No allergies. Tender on the thumb side.",
     "plan": {"summary": "FOOSH, tenderness at the anatomical snuffbox.", "differential": "Scaphoid fracture",
              "investigations": "Scaphoid series X-ray; repeat or MRI if negative and still tender.",
              "management": "Thumb spica splint, analgesia, fit note for work."},
     "diagnosis": "Suspected scaphoid fracture"},
    {"student": "Amira Haddad", "case": "swimmer-shoulder", "days_ago": 4,
     "questions": ["Hi, I'm Amira. What brings you in today?", "When did it start?", "What makes it worse?",
                   "What makes it better?", "How would you describe the pain?", "Any weakness in the arm?",
                   "Can you work or train with it?", "What are you most worried about?"],
     "exams": ["raise-right-arm", "palpate-right-shoulder", "raise-left-arm"],
     "notes": "Swimmer, 2 months, after training increase. Worse with freestyle and overhead reach. "
              "Painful arc 70-120. No weakness. Worried about relay place.",
     "plan": {"differential": "Supraspinatus tendinopathy", "investigations": "Clinical diagnosis; ultrasound if not improving.",
              "management": "Relative rest from freestyle, physiotherapy (rotator cuff and scapular programme), talk to coach."},
     "diagnosis": "Rotator cuff (supraspinatus) tendinopathy"},
    # Tom asks few questions and anchors on the wrong diagnosis.
    {"student": "Tom Nguyen", "case": "shoulder-overhead", "days_ago": 9,
     "questions": ["Does your shoulder hurt?", "Did you fall?"],
     "exams": [],
     "notes": "",
     "plan": {"management": "X-ray shoulder."},
     "diagnosis": "Dislocated shoulder"},
    {"student": "Tom Nguyen", "case": "basketball-ankle", "days_ago": 3,
     "questions": ["What happened?", "Is it broken?"],
     "exams": ["palpate-right-ankle"],
     "notes": "Basketball injury right ankle.",
     "plan": {"investigations": "X-ray ankle.", "management": "Crutches."},
     "diagnosis": "Ankle fracture"},
    # Sofia covers the history well but skips the examination.
    {"student": "Sofia Rossi", "case": "basketball-ankle", "days_ago": 6,
     "questions": ["Hello, what brings you in?", "How did it happen?", "When did it happen?", "Where does it hurt?",
                   "Is there any swelling?", "Could you walk afterwards?", "Do you play any sports?", "What worries you most?"],
     "exams": [],
     "notes": "Rolled R ankle landing at basketball last night. Lateral, swollen quickly. Walked 4 steps. Playoffs in 3 weeks.",
     "plan": {"differential": "Lateral ankle sprain", "management": "RICE, physio, graded return to sport."},
     "diagnosis": "Ankle sprain (ATFL)"},
    {"student": "Sofia Rossi", "case": "ankle-twist", "days_ago": 1,
     "questions": ["Hello, what happened?", "When did this happen?", "Where is the pain?", "Is there swelling?",
                   "Can you put weight on it?"],
     "exams": ["palpate-left-ankle", "invert-left-ankle"],
     "notes": "Twisted ankle on a curb carrying a drum case.",
     "plan": {"differential": "Ankle sprain", "investigations": "Apply Ottawa rules.", "management": "RICE, analgesia."},
     "diagnosis": "Lateral ankle sprain"},
    # Ben examines but never commits to a diagnosis.
    {"student": "Ben Okafor", "case": "cycling-wrist", "days_ago": 5,
     "questions": ["Cem, can you tell me what happened?"],
     "exams": ["palpate-left-wrist", "extend-left-wrist"],
     "notes": "Swollen, deformed left wrist after a bike fall.",
     "plan": {},
     "diagnosis": ""},
    {"student": "Ben Okafor", "case": "wrist-fall", "days_ago": 0,
     "questions": ["What happened to your wrist?", "When did you fall?", "Any allergies?"],
     "exams": ["palpate-right-wrist", "extend-right-wrist"],
     "notes": "Fall yesterday, right wrist, tender thumb side.",
     "plan": {"investigations": "X-ray wrist."},
     "diagnosis": "Possible scaphoid fracture"},
]


COMPANION_ATTEMPTS = [
    {"student": "Amira Haddad", "case": "shoulder-overhead", "days_ago": 0.1,
     "companion": True, "trust_score": 50,
     "questions": ["Where does your shoulder hurt?", "What worries you most?"],
     "exams": ["raise-right-arm"],
     "notes": "Rosa, Sam's wife, says he wants to get back to shelving without asking for help.",
     "plan": {"management": "Discuss activity adjustments and physiotherapy."},
     "diagnosis": "Rotator cuff tendinopathy"},
    {"student": "Ben Okafor", "case": "ankle-twist", "days_ago": 0.2,
     "companion": True, "trust_score": 50,
     "questions": ["When did you roll your ankle?", "What worries you most?"],
     "exams": ["palpate-left-ankle"],
     "notes": "Dani, Lena's bandmate, says Lena is worried about using the pedals at Saturday's show.",
     "plan": {"management": "Discuss comfort measures and a gradual return to activity."},
     "diagnosis": "Lateral ankle sprain"},
]


# --- Sample teacher feedback, so the dashboard shows reviewed consultations ---------------------------------
# turns: student turn number (1 = first question) -> mark and comment.
FEEDBACK = {
    # annotations: (question number, "student" or "patient", exact words, kind, what they could have said, comment)
    ("Priya Raman", "wrist-fall"): {
        "went_well": "A thorough, well-ordered history. You covered mechanism, timing, site, radiation, severity, "
                     "aggravating factors, neurovascular symptoms, function and her concerns, then examined both wrists.",
        "to_improve": "Your opening asked two things at once. When she says she can't remember, follow up rather than "
                      "moving on. Acknowledge her worry about work before closing.",
        "notes": "Strong attempt. Good use of the snuffbox finding in your plan.",
        "grade": {"scores": {"history": 5, "communication": 4, "examination": 4, "reasoning": 5}},
        "turns": {1: {"mark": "improve"}, 3: {"mark": "good"}, 12: {"mark": "good"}, 19: {"mark": "good"},
                  20: {"mark": "improve"}},
        "annotations": [
            (1, "student", "Is it okay if I ask you some questions?", "strike",
             "What brings you in today?", "Lead with one open question. Consent to talk is implied once she sits down."),
            (3, "student", "exactly how it happened", "highlight", "", ""),
            (10, "patient", "Sorry, what do you mean?", "comment",
             "No problem. Did you try anything at home, like ice, rest or painkillers?",
             "When the patient can't answer, make the question more concrete."),
            (12, "student", "numbness or tingling", "highlight", "", "Good neurovascular screen after a fall."),
            (20, "student", "That sounds really stressful with your shift tomorrow.", "comment",
             "That sounds stressful. What would help you most with work this week?",
             "Nice empathy. Turn it into an open question so she can tell you what she needs."),
        ],
    },
    ("Lea Hoffmann", "cycling-wrist"): {
        "went_well": "Clear introduction and a structured history. You checked for head injury, allergies and medication "
                     "before planning, and you picked up her worry about the grandchildren.",
        "to_improve": "Ask about hand dominance and what she needs to do with the hand. Examine the other wrist for comparison "
                      "and check sensation and circulation in the fingers before splinting.",
        "notes": "Big improvement compared with your first attempt.",
        "grade": {"scores": {"history": 4, "communication": 4, "examination": 3, "reasoning": 4}},
        "turns": {
            1: {"mark": "good", "note": "Good introduction and an open opening question."},
            5: {"mark": "good", "note": "Important safety question after a fall from a bike."},
            7: {"mark": "improve", "note": "Fine, but also ask what she took for the pain today."},
            8: {"mark": "good", "note": "Exploring her concern builds trust."},
        },
    },
    ("Tom Nguyen", "basketball-ankle"): {
        "went_well": "You examined the injured ankle.",
        "to_improve": "Let the patient tell the story before jumping to 'Is it broken?'. Cover timing, location, swelling, "
                      "weight bearing and his concerns, then apply the Ottawa ankle rules before deciding on an X-ray.",
        "notes": "",
        "grade": {"scores": {"history": 1, "communication": 2, "examination": 2, "reasoning": 1}},
        "turns": {
            1: {"mark": "good", "note": "Open question, good start."},
            2: {"mark": "improve", "note": "Leading and too early. Ask how it happened and what he could do afterwards."},
        },
    },
}


def plan_text(plan):
    # Same format as planToText in src/plan/planExtras.js.
    return "\n\n".join(f"{key}: {value}" for key, value in plan.items() if value.strip())


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", type=Path,
                        default=Path(os.getenv("AVELIOS_TEACHING_DB", str(ROOT / "logs" / "teaching.sqlite3"))))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--reset", action="store_true", help="delete the existing teaching database first")
    mode.add_argument("--append-companions", action="store_true", help="add the companion examples without changing saved work")
    args = parser.parse_args()

    db = args.db.resolve()
    if db.exists() and db.stat().st_size and not args.append_companions:
        if not args.reset:
            sys.exit(f"{db} already exists. Run again with --reset to replace it with the demo data.")
        db.unlink()

    now = datetime.now(timezone.utc)
    drafts = {} if args.append_companions else CASES
    attempts = COMPANION_ATTEMPTS if args.append_companions else [*ATTEMPTS, *COMPANION_ATTEMPTS]
    feedback_items = {} if args.append_companions else FEEDBACK
    with TestClient(create_app(dialogue_adapter=LocalDialogueAdapter(), teaching_path=db)) as api:
        case_ids = {}
        for key, draft in drafts.items():
            response = api.post("/api/v1/teaching/cases", json=draft)
            response.raise_for_status()
            case = response.json()
            case_ids[key] = case["id"]
            print(f"case     {case['patient_name']:<14} {case['title']}  ({case['id']})")

        dated = []
        sessions = {}
        # Saved in a shuffled order, neither by date nor by name, so the dashboard's sorting is what orders the list.
        existing = set()
        if args.append_companions:
            saved = api.get("/api/v1/teaching/submissions")
            saved.raise_for_status()
            for item in saved.json():
                view = item["session"]
                first = next((turn["student_text"] for turn in view["history"] if turn["kind"] == "dialogue"), None)
                if view.get("companion"):
                    existing.add((item["student"], view["case"]["id"], first))
        order = list(attempts)
        random.Random(2026).shuffle(order)
        for attempt in order:
            case_id = case_ids.get(attempt["case"], attempt["case"])
            if (attempt["student"], case_id, attempt["questions"][0]) in existing:
                continue
            encounter = api.post("/api/v1/sessions", json={"case_id": case_id, "companion": attempt.get("companion", False)})
            encounter.raise_for_status()
            encounter = encounter.json()
            path = f"/api/v1/sessions/{encounter['session_id']}"
            facts = set()
            for question in attempt["questions"]:
                turn = api.post(f"{path}/utterances", json={"text": question, "trust_score": attempt.get("trust_score")})
                turn.raise_for_status()
                facts.update(turn.json()["facts_revealed"])
            for option in attempt["exams"]:
                api.post(f"{path}/exams", json={"asset": encounter["case"]["asset"], "action": "regional",
                                                "option_id": option}).raise_for_status()
            submitted = api.post(f"{path}/submission", json={
                "student": attempt["student"], "notes": attempt["notes"], "plan": plan_text(attempt["plan"]),
                "diagnosis": attempt["diagnosis"]})
            submitted.raise_for_status()
            # Spread submissions over the past two weeks, at plausible teaching hours.
            when = now - timedelta(days=attempt["days_ago"])
            if attempt["days_ago"] >= 1:  # Older work at plausible teaching hours; today's stays in the past.
                when = when.replace(hour=8 + 7 * len(dated) % 10, minute=11 * len(dated) % 60)
            dated.append((encounter["session_id"], when.isoformat()))
            sessions[(attempt["student"], attempt["case"])] = (encounter["session_id"], api.get(path).json()["history"])
            print(f"attempt  {attempt['student']:<14} {encounter['case']['patient_name']:<14} "
                  f"{len(attempt['questions'])} questions, {len(attempt['exams'])} exams, facts: {', '.join(sorted(facts)) or '-'}")

        for (student, case), feedback in feedback_items.items():
            session_id, history = sessions[(student, case)]
            # Map "nth question" to the turn sequence numbers the review uses.
            dialogue = [turn["sequence"] for turn in history if turn["kind"] == "dialogue"]
            turns = {str(dialogue[n - 1]): {"mark": None, "note": "", **mark} for n, mark in feedback["turns"].items()}
            annotations = []
            for n, speaker, quote, kind, note, follow_up in feedback.get("annotations", []):
                turn = next(turn for turn in history if turn["sequence"] == dialogue[n - 1])
                text = turn["student_text"] if speaker == "student" else turn["reply"]["text"]
                start = text.index(quote)
                annotations.append({"id": str(uuid4()), "sequence": turn["sequence"], "speaker": speaker, "start": start,
                                    "end": start + len(quote), "kind": kind, "note": note, "follow_up": follow_up})
            api.put(f"/api/v1/teaching/submissions/{session_id}/feedback",
                    json={**feedback, "turns": turns, "annotations": annotations}).raise_for_status()
            print(f"feedback {student:<14} {case}")

    with closing(sqlite3.connect(db)) as conn, conn:
        for session_id, when in dated:
            (data,), = conn.execute("SELECT data FROM submissions WHERE id = ?", (session_id,))
            record = json.loads(data)
            record["submitted_at"] = when
            conn.execute("UPDATE submissions SET data = ? WHERE id = ?", (json.dumps(record), session_id))

    print(f"\n{len(drafts)} teacher cases, {len(dated)} submissions and {len(feedback_items)} teacher reviews written to {db}")


if __name__ == "__main__":
    main()
