"""The results visit: the student comes back with the imaging result and breaks the news.

Breaking bad news is the other half of what students practise with simulated patients. This engine follows the
SPIKES protocol (Baile et al., The Oncologist 2000): Setting, Perception, Invitation, Knowledge, Emotions and
Strategy & Summary. It is deterministic. Each student turn is matched for SPIKES moves, the patient's emotional state
moves from waiting to upset to raising their worry to settled, and every reply is an authored line in the patient's
voice from backend/results/<case>.json. The patient never states the result or any clinical fact: they only react to
what the student says. Each move is recorded with the student's own words so the review can quote them.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from .conversation import JARGON, line_options, small_talk
from .models import Reply

RESULTS = {path.stem: json.loads(path.read_text(encoding="utf-8"))
           for path in sorted((Path(__file__).resolve().parent / "results").glob("*.json"))}

for case_id, data in tuple(RESULTS.items()):
    if clinical_case_id := data.get("clinical_case_id"):
        source = RESULTS[clinical_case_id]
        if data["lines"].keys() != source["lines"].keys():
            raise ValueError(f"Results visit reactions do not match the clinical case for {case_id}")
        RESULTS[case_id] = {**source, **data, "report": {**source["report"], **data["report"]}}

MOVES = {
    # S: a private moment, the patient comfortable, someone with them if they want.
    "setting": r"\b(?:is (?:now|this) (?:a good|an ok(?:ay)?|an all right) time|(?:have|take) a seat|sit down|"
               r"somewhere (?:private|quiet)|(?:would|do) you (?:like|want) (?:someone|anyone|a (?:friend|relative|family member)) "
               r"(?:here|with you|to (?:join|be here|be with you))|are you comfortable|is it (?:ok(?:ay)?|all right) (?:to talk|if we talk))\b",
    # P: what the patient already understands or expects.
    "perception": r"\b(?:what (?:do|did) you (?:understand|know|think|make of)|what(?:'s| is) your understanding|"
                  r"what have you been told|what were you (?:expecting|thinking|hoping)|do you know why we|"
                  r"why do you think we|what are you (?:expecting|worried|thinking)|"
                  r"what did (?:the (?:other )?(?:doctor|nurse|team)|they|anyone|we) (?:tell|say to) you)\b",
    # I: how much the patient wants to know.
    "invitation": r"\b(?:would you like (?:me to|to) (?:go through|explain|hear|know|talk)|how much (?:detail|information) "
                  r"would you like|shall i (?:go through|explain|tell you)|do you want me to (?:explain|go through|tell)|"
                  r"are you ready (?:for|to hear)|is it (?:ok(?:ay)?|all right) if i (?:go through|explain|tell you)|"
                  r"(?:are you )?happy for me to (?:go through|explain|tell)|shall we (?:go through|look at|talk through))\b",
    # K: a warning shot before the news.
    "warning": r"\b(?:i'?m afraid|unfortunately|i'?m (?:so |really )?sorry to (?:say|tell you|have to)|"
               r"(?:it'?s|this is|that'?s) not (?:quite )?the news|not (?:the )?(?:good|great) news|"
               r"not what (?:we|you) (?:were )?hoping|i have (?:some )?(?:bad|difficult|disappointing|serious) news|"
               r"the results? (?:shows?|showed) something)\b",
    # E: naming, understanding, respecting, supporting or exploring the patient's emotion (NURSE).
    "empathy": r"\b(?:you (?:seem|look|sound) (?:upset|worried|shocked|frustrated|disappointed)|this (?:must|might|can) be "
               r"(?:hard|a shock|difficult|a lot|frustrating|disappointing)|(?:that|it) (?:must|might|can) be "
               r"(?:hard|a shock|difficult|a lot|frustrating|disappointing|upsetting|worrying)|i can (?:see|imagine|understand|tell)|"
               r"(?:that'?s|it'?s) (?:completely |totally |really )?(?:understandable|a lot to take in|a shock|frustrating|"
               r"disappointing)|(?:it'?s|that'?s) (?:ok(?:ay)?|normal|natural) to (?:feel|be)|take (?:your|a) (?:time|moment)|"
               r"i'?m (?:so |really |very )?sorry(?! to (?:say|tell))|what (?:worries|concerns|scares|bothers) you|"
               r"how (?:are you feeling|do you feel|does that (?:make you feel|sound|feel))|tell me (?:more )?about (?:what|how)|"
               r"we(?:'ll| will) (?:get through|work (?:this |it )?out|sort (?:this |it )?out|help)|"
               r"i(?:'ll| will) (?:help|make sure|support|be here)|you(?:'re| are) not (?:alone|on your own)|"
               r"are you (?:ok(?:ay)?|all right)|isn'?t what you (?:wanted|were hoping) to hear|"
               r"i (?:understand|know) (?:this|that|it|how) (?:is|must|can|might|feels?)|(?:that'?s|it'?s) a lot\b)",
    # S: a check that the patient has understood and can ask.
    "summary": r"\b(?:does (?:that|this|all that) make sense|any (?:other |more )?questions|what questions|"
               r"can you (?:tell|repeat|explain) (?:it |that |what )?(?:back|to me)|what will you|to (?:summari[sz]e|recap)|"
               r"so to (?:summari[sz]e|recap)|is there anything (?:else|you'?d like)|is that clear|have i explained|"
               r"do you understand|what you(?:'ll| will) do|(?:tell|show) me what you)\b",
}
MOVES = {key: re.compile(pattern) for key, pattern in MOVES.items()}
# Saying what a term means right away counts as explaining it.
EXPLAINS = re.compile(r"\b(?:which (?:means|is)|that means|in other words|in (?:plain|simple) (?:words|terms|english)|"
                      r"basically|a (?:small|little) bone|a bone (?:in|at|near)|a tendon|the (?:tendon|bone|ligament) (?:that|which)|"
                      r"meaning|called|known as|one of the (?:small )?bones|a (?:small )?(?:crack|break) in)\b")
# "How has it been?" before the news: the patient answers, then asks for the result.
HOW_IS_IT = re.compile(r"\bhow(?:'s| is| has| are)(?: it| the \w+| your \w+| you)(?: been| feeling| doing)?\b")


def has_term(text: str, terms: list[str]) -> list[str]:
    return [term for term in terms if re.search(rf"(?<![a-z]){re.escape(term)}", text)]


@dataclass
class Evidence:
    sequence: int
    quote: str


@dataclass
class ResultsState:
    """What has happened so far in the results conversation."""
    started_after: int
    stage: str = "waiting"  # waiting, emotional, concern, settled
    disclosed_at: int | None = None
    warned_before: bool = False
    blunt: bool = False
    cues_offered: int = 0
    cues_answered: int = 0
    cues_missed: int = 0
    asked_question: bool = False
    misinformed_at: int | None = None
    jargon: dict[str, bool] = field(default_factory=dict)  # term -> explained
    pending_jargon: list[str] = field(default_factory=list)
    evidence: dict[str, list[Evidence]] = field(default_factory=dict)
    said: dict[str, int] = field(default_factory=dict)
    turns: int = 0


class ResultsVisit:
    def available(self, case_id: str) -> bool:
        return case_id in RESULTS

    def report(self, case_id: str) -> dict:
        return RESULTS[case_id]["report"]

    def start(self, history_length: int) -> ResultsState:
        return ResultsState(started_after=history_length)

    def reply(self, case_id: str, mood: str, state: ResultsState, text: str, sequence: int) -> Reply:
        data = RESULTS[case_id]
        lowered = text.lower().replace("’", "'")
        state.turns += 1

        def line(key: str) -> str:
            options = data["lines"].get(key) or line_options(case_id, key, mood)
            index = state.said.get(key, 0)
            state.said[key] = index + 1
            return options[index % len(options)]

        def note(move: str) -> None:
            state.evidence.setdefault(move, []).append(Evidence(sequence, text.strip()))

        moves = {move for move, pattern in MOVES.items() if pattern.search(lowered)}
        for move in moves:
            note(move)
        news = has_term(lowered, data["news"])
        strategy = has_term(lowered, data["strategy"])
        concern = has_term(lowered, data["concern"])
        explained = bool(EXPLAINS.search(lowered))
        found = has_term(lowered, data["jargon"]) + [match.lower() for match in JARGON.findall(lowered)]
        terms = [term for term in dict.fromkeys(found) if term not in state.jargon]
        for term in terms:
            state.jargon[term] = explained or bool(news and term not in news and explained)
        unexplained = [term for term in terms if not state.jargon[term]]
        # Explaining a term the patient asked about, in the next turn, still counts.
        answered_jargon = explained and bool(state.pending_jargon)
        if explained:
            for term in state.pending_jargon:
                state.jargon[term] = True
            state.pending_jargon = []
        bad_news = data.get("kind", "bad") == "bad"
        parts: list[str] = []
        expression = "neutral"

        greeting = small_talk(lowered.strip(" .!?")) if len(lowered) < 60 else None
        # News that contradicts the result: the patient believes it, and the review flags it.
        wrong = bool(data.get("misinform") and re.search(data["misinform"], lowered))
        if wrong and state.disclosed_at is None:
            note("misinformed")
            if state.misinformed_at is None:
                state.misinformed_at = sequence
            return Reply(text=line("misinformed"))
        if state.disclosed_at is None:
            if news:
                # The news itself. Without a warning, a check of what they expect or their permission, it lands hard.
                state.disclosed_at = sequence
                state.warned_before = state.warned_before or "warning" in moves
                # Good news needs no warning shot; bad news given cold is blunt.
                state.blunt = bad_news and not state.warned_before and not ({"perception", "invitation"} & state.evidence.keys())
                note("knowledge")
                parts.append(line("news_after_wrong" if state.misinformed_at else "news_blunt" if state.blunt else "news_gentle"))
                if unexplained:
                    parts.append(line_options(case_id, "jargon")[0].replace("{term}", unexplained[0]))
                    state.pending_jargon = unexplained
                parts.append(line("cue"))
                state.cues_offered += 1
                state.stage = "emotional"
                expression = "concerned"
            else:
                if "warning" in moves:
                    state.warned_before = True
                for move, key in (("setting", "setting"), ("perception", "perception"), ("invitation", "invitation")):
                    if move in moves:
                        parts.append(line(key))
                if "warning" in moves and not parts:
                    parts.append(line("warned"))
                    expression = "concerned"
                if not parts:
                    if greeting in {"greeting", "introduction"}:
                        parts.append(line_options(case_id, "greeting")[0])
                    elif HOW_IS_IT.search(lowered) and "since" not in state.said:
                        state.said["since"] = 1
                        parts.append(data["lines"]["since"][0])
                    parts.append(line("waiting"))
        else:
            if unexplained:
                parts.append(line_options(case_id, "jargon")[0].replace("{term}", unexplained[0]))
                state.pending_jargon = unexplained
            if state.stage == "emotional":
                if answered_jargon and "empathy" not in moves:
                    # Explaining the word they asked about is not ignoring them; the feeling is still there.
                    parts.append(line("listening"))
                    expression = "concerned"
                elif "empathy" in moves:
                    # Acknowledged, the patient says what is really on their mind.
                    state.cues_answered += 1
                    parts.append(line("empathy"))
                    state.stage = "concern"
                else:
                    # Moving on to facts while the patient is still upset is a missed emotional cue.
                    state.cues_missed += 1
                    note("missed_cue")
                    parts.append(line("cue_ignored"))
                    expression = "concerned"
                    if state.cues_missed >= 2:
                        parts.append(line("concern_again"))
                        state.stage = "concern"
            elif state.stage == "concern":
                if strategy and concern:
                    note("strategy")
                    parts.append(line("strategy_heard"))
                    state.stage = "settled"
                elif strategy:
                    note("strategy")
                    parts.append(line("strategy_partial"))
                    parts.append(line("concern_again"))
                elif "empathy" in moves:
                    parts.append(line_options(case_id, "reassurance")[0])
                    parts.append(line("concern_again"))
                else:
                    parts.append(line("concern_again"))
            else:
                if strategy:
                    note("strategy")
                if "summary" in moves:
                    if not state.asked_question and re.search(r"\bquestions?\b", lowered):
                        state.asked_question = True
                        parts.append(line("question"))
                    elif re.search(r"\bquestions?\b", lowered):
                        parts.append(line("no_more_questions"))
                    else:
                        parts.append(line("summary"))
                elif greeting in {"thanks", "farewell"}:
                    parts.append(line_options(case_id, greeting)[0])
                else:
                    parts.append(line("listening"))
        return Reply(text=" ".join(dict.fromkeys(parts)), expression=expression)

    def review(self, case_id: str, state: ResultsState) -> dict:
        """The SPIKES review: each step met or not, with the student's own words as evidence."""
        data = RESULTS[case_id]
        evidence = {move: [{"sequence": item.sequence, "quote": item.quote} for item in items]
                    for move, items in state.evidence.items()}
        disclosed = state.disclosed_at is not None
        before = lambda move: [item for item in evidence.get(move, []) if disclosed and item["sequence"] <= state.disclosed_at]
        unexplained = sorted(term for term, done in state.jargon.items() if not done)
        steps = [
            {"id": "setting", "letter": "S", "label": "Setting up: checked it was a good moment and the patient was comfortable",
             "met": bool(evidence.get("setting")), "evidence": evidence.get("setting", [])},
            {"id": "perception", "letter": "P", "label": "Perception: asked what the patient already understood before the news",
             "met": bool(before("perception")), "evidence": before("perception")},
            {"id": "invitation", "letter": "I", "label": "Invitation: asked how much the patient wanted to know",
             "met": bool(before("invitation")), "evidence": before("invitation")},
            {"id": "accuracy", "letter": "!", "label": "Accuracy: never told the patient something the result contradicts",
             "met": state.misinformed_at is None, "evidence": evidence.get("misinformed", [])},
            {"id": "knowledge", "letter": "K",
             "label": ("Knowledge: gave a warning shot, then the news in plain words" if data.get("kind", "bad") == "bad"
                       else "Knowledge: gave the news in plain words"),
             "met": disclosed and (state.warned_before or data.get("kind", "bad") != "bad") and not unexplained,
             "evidence": evidence.get("warning", []) + evidence.get("knowledge", [])},
            {"id": "emotions", "letter": "E", "label": "Emotions: responded to the patient's reaction before moving on",
             "met": state.cues_answered > 0 and state.cues_missed == 0,
             "evidence": evidence.get("empathy", [])},
            {"id": "strategy", "letter": "S", "label": "Strategy and summary: a plan that met the patient's worry, and a check of understanding",
             "met": state.stage == "settled" and bool(evidence.get("summary")),
             "evidence": evidence.get("strategy", []) + evidence.get("summary", [])},
        ]
        return {
            "report": self.report(case_id),
            "kind": data.get("kind", "bad"),
            "steps": steps,
            "disclosure": {
                "sequence": state.disclosed_at, "warned": state.warned_before, "blunt": state.blunt,
                # Student turns spent preparing the patient before the news.
                "turns_before_news": None if not disclosed else state.disclosed_at - state.started_after - 1,
                "unexplained_jargon": unexplained,
            },
            "cues": {"offered": state.cues_offered, "answered": state.cues_answered, "missed": state.cues_missed,
                     "missed_evidence": evidence.get("missed_cue", [])},
            "outcome": {"waiting": "The news was never given.", "emotional": "The patient was still upset when the visit ended.",
                        "concern": "The patient's worry about daily life was left open.",
                        "settled": "The patient left with a plan they could live with."}[state.stage],
            "settled": state.stage == "settled",
            "turns": state.turns,
        }
