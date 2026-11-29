"""Load a saved speaking style independently of the case's clinical evidence."""

import json
from pathlib import Path

from .casebook import Case

CARDS = json.loads((Path(__file__).resolve().parents[1] / "shared/persona-cards.json").read_text(encoding="utf-8"))


def speaking_style(case: Case) -> tuple[str, ...]:
    # Older demo case descriptions also mention clinical concerns. The saved voice card is style only.
    card = CARDS.get(case.id)
    if card:
        return (card["voice"],)
    return tuple(dict.fromkeys(style for style in (case.dialogue_style, case.personality) if style))
