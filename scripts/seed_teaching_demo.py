"""Fill the teacher dashboard with fictional demo data.

Publishes three teacher-authored patient cases and runs fictional students through real consultations
(interview questions, examinations, notes, plan, diagnosis) using the case service's deterministic local
dialogue engine, then submits each one for teacher review. No API keys or network access are needed.

All names and clinical content are fictional demo data.

    .venv/Scripts/python.exe scripts/seed_teaching_demo.py            # Windows
    .venv/bin/python scripts/seed_teaching_demo.py                    # macOS / Linux
    ... --reset      replace an existing teaching database
    ... --db PATH    write somewhere else (default: AVELIOS_TEACHING_DB or logs/teaching.sqlite3)

Restart `npm run dev` afterwards if the case service was started before the teacher routes existed.
"""
import argparse
import json
import os
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient  # noqa: E402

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
     "questions": ["What happened?"],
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


# --- Sample teacher feedback, so the dashboard shows reviewed consultations ---------------------------------
# turns: student turn number (1 = first question) -> mark and comment. Drawing points are fractions of the board.
def circle(cx, cy, r=0.035, steps=24):
    import math
    return [[round(cx + r * math.cos(2 * math.pi * i / steps), 4), round(cy + r * 0.75 * math.sin(2 * math.pi * i / steps), 4)]
            for i in range(steps + 1)]


FEEDBACK = {
    ("Lea Hoffmann", "cycling-wrist"): {
        "went_well": "Clear introduction and a structured history. You checked for head injury, allergies and medication "
                     "before planning, and you picked up her worry about the grandchildren.",
        "to_improve": "Ask about hand dominance and what she needs to do with the hand. Examine the other wrist for comparison "
                      "and check sensation and circulation in the fingers before splinting.",
        "notes": "Big improvement compared with your first attempt.",
        "turns": {
            1: {"mark": "good", "note": "Good introduction and an open opening question."},
            5: {"mark": "good", "note": "Important safety question after a fall from a bike."},
            7: {"mark": "improve", "note": "Fine, but also ask what she took for the pain today."},
            8: {"mark": "good", "note": "Exploring her concern builds trust."},
        },
        "board": {"background": "body", "strokes": [
            {"tool": "pen", "color": "#b5452f", "width": 0.006, "points": circle(0.415, 0.585)},
            {"tool": "highlighter", "color": "#f2c230", "width": 0.035, "points": [[0.53, 0.47], [0.53, 0.6]]},
        ]},
    },
    ("Tom Nguyen", "basketball-ankle"): {
        "went_well": "You examined the injured ankle.",
        "to_improve": "Let the patient tell the story before jumping to 'Is it broken?'. Cover timing, location, swelling, "
                      "weight bearing and his concerns, then apply the Ottawa ankle rules before deciding on an X-ray.",
        "notes": "",
        "turns": {
            1: {"mark": "good", "note": "Open question, good start."},
            2: {"mark": "improve", "note": "Leading and too early. Ask how it happened and what he could do afterwards."},
        },
        "board": {"background": "body", "strokes": [
            {"tool": "pen", "color": "#2f6fb3", "width": 0.006, "points": circle(0.6, 0.95, 0.03)},
        ]},
    },
}


def plan_text(plan):
    # Same format as planToText in src/plan/planExtras.js.
    return "\n\n".join(f"{key}: {value}" for key, value in plan.items() if value.strip())


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", type=Path,
                        default=Path(os.getenv("AVELIOS_TEACHING_DB", str(ROOT / "logs" / "teaching.sqlite3"))))
    parser.add_argument("--reset", action="store_true", help="delete the existing teaching database first")
    args = parser.parse_args()

    db = args.db.resolve()
    if db.exists() and db.stat().st_size:
        if not args.reset:
            sys.exit(f"{db} already exists. Run again with --reset to replace it with the demo data.")
        db.unlink()

    now = datetime.now(timezone.utc)
    with TestClient(create_app(teaching_path=db)) as api:
        case_ids = {}
        for key, draft in CASES.items():
            response = api.post("/api/v1/teaching/cases", json=draft)
            response.raise_for_status()
            case = response.json()
            case_ids[key] = case["id"]
            print(f"case     {case['patient_name']:<14} {case['title']}  ({case['id']})")

        dated = []
        sessions = {}
        # Oldest first: the dashboard lists submissions in the order they were saved, newest on top.
        for attempt in sorted(ATTEMPTS, key=lambda item: -item["days_ago"]):
            case_id = case_ids.get(attempt["case"], attempt["case"])
            encounter = api.post("/api/v1/sessions", json={"case_id": case_id})
            encounter.raise_for_status()
            encounter = encounter.json()
            path = f"/api/v1/sessions/{encounter['session_id']}"
            facts = set()
            for question in attempt["questions"]:
                turn = api.post(f"{path}/utterances", json={"text": question})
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
            when = (now - timedelta(days=attempt["days_ago"])).replace(hour=9 + len(dated) % 8, minute=7 * len(dated) % 60)
            dated.append((encounter["session_id"], when.isoformat()))
            sessions[(attempt["student"], attempt["case"])] = (encounter["session_id"], api.get(path).json()["history"])
            print(f"attempt  {attempt['student']:<14} {encounter['case']['patient_name']:<14} "
                  f"{len(attempt['questions'])} questions, {len(attempt['exams'])} exams, facts: {', '.join(sorted(facts)) or '-'}")

        for (student, case), feedback in FEEDBACK.items():
            session_id, history = sessions[(student, case)]
            # Map "nth question" to the turn sequence numbers the review uses.
            dialogue = [turn["sequence"] for turn in history if turn["kind"] == "dialogue"]
            turns = {str(dialogue[n - 1]): mark for n, mark in feedback["turns"].items()}
            api.put(f"/api/v1/teaching/submissions/{session_id}/feedback",
                    json={**feedback, "turns": turns}).raise_for_status()
            print(f"feedback {student:<14} {case}")

    with closing(sqlite3.connect(db)) as conn, conn:
        for session_id, when in dated:
            (data,), = conn.execute("SELECT data FROM submissions WHERE id = ?", (session_id,))
            record = json.loads(data)
            record["submitted_at"] = when
            conn.execute("UPDATE submissions SET data = ? WHERE id = ?", (json.dumps(record), session_id))

    print(f"\n{len(CASES)} teacher cases, {len(ATTEMPTS)} submissions and {len(FEEDBACK)} teacher reviews written to {db}")


if __name__ == "__main__":
    main()
