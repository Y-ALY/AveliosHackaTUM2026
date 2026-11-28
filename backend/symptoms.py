from datetime import date, time


# Teaching examples from published clinical references. These are not frequency estimates.
SYMPTOM_PATTERNS = {
    "scaphoid-fracture": {
        "diagnosis": "Scaphoid fracture",
        "source_name": "AAOS · Scaphoid fracture",
        "source_url": "https://www.orthoinfo.org/bodypart/hand-wrist/scaphoid-fracture-of-the-wrist/",
        "areas": {"thumb-side-wrist": "the thumb side of my wrist, just below my thumb"},
    },
    "lateral-ankle-sprain": {
        "diagnosis": "Lateral ankle sprain",
        "source_name": "AAOS · Sprained ankle",
        "source_url": "https://www.orthoinfo.org/bodypart/foot-ankle/sprained-ankle/",
        "areas": {"outer-ankle": "the outside of my ankle"},
    },
    "rotator-cuff-tendinitis": {
        "diagnosis": "Rotator cuff tendinitis",
        "source_name": "AAOS · Shoulder impingement and rotator cuff tendinitis",
        "source_url": "https://www.orthoinfo.org/bodypart/shoulder/shoulder-impingementrotator-cuff-tendinitis/",
        "areas": {"front-shoulder": "the front of my shoulder", "side-shoulder": "the side of my shoulder",
                  "outer-upper-arm": "the outside of my upper arm"},
    },
    "uterine-fibroids": {
        "diagnosis": "Uterine fibroids",
        "source_name": "NHS · Fibroids",
        "source_url": "https://www.nhs.uk/conditions/fibroids/",
        "areas": {"abdomen": "my belly", "lower-back": "my lower back"},
    },
    "ovarian-cyst": {
        "diagnosis": "Ovarian cyst",
        "source_name": "NHS · Ovarian cyst",
        "source_url": "https://www.nhs.uk/conditions/ovarian-cyst/",
        "areas": {"pelvis": "my lower pelvis"},
    },
}


def onset_reply(start: date, precision: str, today: date, clock: time | None = None) -> str:
    if precision == "exact":
        suffix = f" at {clock.hour % 12 or 12}:{clock.minute:02d} {'AM' if clock.hour < 12 else 'PM'}" if clock else ""
        return f"It started on {start.strftime('%B')} {start.day}, {start.year}{suffix}."
    days = max(0, (today - start).days)
    if days == 0:
        estimate = "sometime today"
    elif days == 1:
        estimate = "around yesterday"
    elif days < 7:
        estimate = f"about {days} days ago"
    elif days < 56:
        weeks = round(days / 7)
        estimate = "about a week ago" if weeks == 1 else f"about {weeks} weeks ago"
    else:
        months = round(days / 30.44)
        estimate = f"about {months} months ago"
    if precision == "unsure":
        return f"I'm not sure exactly, but I think it started {estimate}."
    return f"I'd say it started {estimate}."
