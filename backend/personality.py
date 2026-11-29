"""Personality-driven trust modifiers.

Each case may carry a personality profile (impatient, anxious, stoic or cooperative). Before the patient replies, the
student's turn is checked against the profile's sensitivities: a triggered habit costs trust and gives the patient a
reaction to show in character; the matching recovery wins that trust back once. These events change patient trust
only. They never touch grade deductions (communication incidents) or practice points.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from .models import DialogueTurn, ExamTurn, PersonalityEvent, PersonalityProfile, PersonalitySummary

JARGON = [(re.compile(rf"\b(?:{entry['pattern']})\b", re.I), re.compile(entry["gloss"], re.I) if entry.get("gloss") else None, entry["term"])
          for entry in json.loads((Path(__file__).resolve().parents[1] / "shared" / "medical-jargon.json").read_text(encoding="utf-8"))]

RAMBLING_WORDS = 60
# A sensitive topic asked within the first few questions, before any rapport, feels pushy to a guarded patient.
EARLY_TURNS = 4
SENSITIVE = re.compile(r"\b(alcohol|drink(?:ing)?|drugs?|cannabis|smok\w*|sex\w*|partner|relationship|mental health|depress\w*|"
                       r"anxiety|suicid\w*|self[- ]harm|money|financ\w*|debt|abuse|violence|safe at home|weight|pregnan\w*)\b", re.I)
PERMISSION = re.compile(r"\b(is it (?:ok(?:ay)?|all right) if i ask|do you mind if i ask|if you(?:'re| are) comfortable|"
                        r"you don't have to (?:answer|tell)|only if you want|i ask (?:everyone|all my patients)|would you be comfortable)\b", re.I)
MINIMIZE = re.compile(r"\b(it(?:'s| is) (?:just|only|probably just) (?:a )?(?:sprain|bruise|strain|niggle|little)|can't be that bad|"
                      r"not that bad|it's nothing|you'll be (?:fine|ok(?:ay)?)|tough it out|stop worrying|nothing to worry about)\b", re.I)
EXAM_ANNOUNCED = re.compile(r"\b(examin\w*|exam|check|look at|have a look|feel|press\w*|touch|move|test|lift|raise|bend|"
                            r"listen to|take your (?:pulse|blood pressure|temperature))\b", re.I)
RECOVERY = {
    "rambling_or_repetition": re.compile(
        r"\b(so to sum(?:marise|marize)?|to recap|let me sum(?:marise|marize)|in short|quick summary|so far you(?:'ve| have) told me|"
        r"i know you(?:'re| are) (?:busy|short on time|in a hurry)|(?:i )?won't keep you (?:long)?|i'll be quick|to save you time|"
        r"respect your time|keep (?:this|it) (?:short|brief))\b", re.I),
    "unexplained_jargon": re.compile(
        r"\b(which means|that (?:just )?means|in plain (?:words|language|english)|in other words|simply put|basically|"
        r"what worries you(?: most)?|what are you (?:most )?worried about|what concerns you)\b", re.I),
    "unannounced_exam": re.compile(
        r"\b(which means|that (?:just )?means|in plain (?:words|language|english)|in other words|simply put|"
        r"what worries you(?: most)?|what are you (?:most )?worried about|what concerns you|i(?:'m| am) going to (?:gently )?(?:examine|check|press|feel))\b", re.I),
    "rushed_sensitive_topic": re.compile(
        r"\b(that makes sense|i understand why|it(?:'s| is) (?:your choice|up to you)|only if you(?:'re| are) comfortable|"
        r"you don't have to|is it (?:ok(?:ay)?|all right) if i ask|would you be comfortable|thank you for (?:telling|sharing))\b", re.I),
}
STOP = {"what", "when", "where", "which", "your", "have", "does", "with", "that", "this", "there", "about", "would", "could", "tell", "please"}


def summary(profile: PersonalityProfile | None) -> PersonalitySummary | None:
    return PersonalitySummary(archetype=profile.archetype, label=profile.label, starting_trust=profile.starting_trust) if profile else None


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9']+", text.lower().replace("’", "'"))


def _students(history) -> list[DialogueTurn]:
    return [turn for turn in history if isinstance(turn, DialogueTurn)]


def _repeats_answered(text: str, history) -> str | None:
    """A question the patient already answered in full, asked again in nearly the same words.

    Re-asking something the patient held back or did not confirm is legitimate, so it never counts.
    """
    asked = {word for word in _words(text) if len(word) > 3 and word not in STOP}
    if len(asked) < 2:
        return None
    for turn in _students(history):
        if not turn.facts_revealed or turn.withheld_facts or turn.unconfirmed_topics:
            continue
        before = {word for word in _words(turn.student_text) if len(word) > 3 and word not in STOP}
        if before and len(asked & before) / len(asked | before) >= .75:
            return turn.student_text
    return None


def _owed(profile: PersonalityProfile, history) -> dict[str, int]:
    """Trust each sensitivity has cost and not yet won back."""
    owed = {sensitivity.trigger_id: 0 for sensitivity in profile.sensitivities}
    for turn in history:
        event = getattr(turn, "personality_event", None)
        if event and event.trigger_id in owed:
            owed[event.trigger_id] -= event.trust_delta  # a penalty's delta is negative, a recovery's positive
    return {trigger: max(0, amount) for trigger, amount in owed.items()}


def _penalty(sensitivity, reason: str) -> PersonalityEvent:
    return PersonalityEvent(trigger_id=sensitivity.trigger_id, kind="penalty", trust_delta=sensitivity.trust_delta,
                            patient_reaction_cue=sensitivity.patient_reaction_cue, reason=reason)


def evaluate_utterance(profile: PersonalityProfile | None, history, text: str) -> PersonalityEvent | None:
    """The personality event for this student turn, decided before the patient replies. At most one per turn."""
    if profile is None or not profile.sensitivities:
        return None
    words = _words(text)
    for sensitivity in profile.sensitivities:
        trigger = sensitivity.trigger_id
        if trigger == "rambling_or_repetition":
            repeated = _repeats_answered(text, history)
            if len(words) > RAMBLING_WORDS:
                return _penalty(sensitivity, f"Rambled for {len(words)} words.")
            if repeated:
                return _penalty(sensitivity, f"Repeated a question already answered: “{repeated}”.")
        elif trigger == "unexplained_jargon":
            for pattern, gloss, term in JARGON:
                if pattern.search(text) and not (gloss and gloss.search(text)):
                    return _penalty(sensitivity, f"Used “{term}” without explaining it.")
        elif trigger == "rushed_sensitive_topic":
            early = len(_students(history)) < EARLY_TURNS
            rapport = PERMISSION.search(text) or any(PERMISSION.search(turn.student_text) for turn in _students(history))
            topic = SENSITIVE.search(text)
            if topic and early and not rapport:
                return _penalty(sensitivity, f"Asked about {topic.group(0).lower()} before building rapport.")
            minimized = MINIMIZE.search(text)
            if minimized:
                return _penalty(sensitivity, f"Minimized the patient's pain: “{minimized.group(0)}”.")
    owed = _owed(profile, history)
    for sensitivity in profile.sensitivities:
        if owed.get(sensitivity.trigger_id) and RECOVERY[sensitivity.trigger_id].search(text):
            gain = min(sensitivity.recovery_delta, owed[sensitivity.trigger_id])
            return PersonalityEvent(
                trigger_id=sensitivity.trigger_id, kind="recovery", trust_delta=gain,
                patient_reaction_cue="Relax a little and sound more at ease: the student just did what you needed.",
                reason=sensitivity.recovery_action)
    return None


def evaluate_exam(profile: PersonalityProfile | None, history) -> PersonalityEvent | None:
    """An examination started without first saying what it involves. One event per run of consecutive exams."""
    if profile is None:
        return None
    sensitivity = next((item for item in profile.sensitivities if item.trigger_id == "unannounced_exam"), None)
    if sensitivity is None or (history and isinstance(history[-1], ExamTurn)):
        return None
    last = next((turn for turn in reversed(history) if isinstance(turn, DialogueTurn)), None)
    if last is not None and EXAM_ANNOUNCED.search(last.student_text):
        return None
    return _penalty(sensitivity, "Examined the patient without explaining it first.")
