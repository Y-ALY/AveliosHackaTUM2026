"""Load a saved speaking style independently of the case's clinical evidence."""

import json
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .casebook import Case

CARDS = {key: card for key, card in json.loads(
    (Path(__file__).resolve().parents[1] / "shared/persona-cards.json").read_text(encoding="utf-8")
).items() if not key.startswith("_")}
CLINICAL_WORDING = {file.stem: json.loads(file.read_text(encoding="utf-8"))
                    for file in Path(__file__).with_name("patients").glob("*.json")}


def persona_card(case: "Case") -> dict:
    return CARDS.get(case.id, {})


def speaking_style(case: "Case") -> tuple[str, ...]:
    # Older demo case descriptions also mention clinical concerns. The saved voice card is style only.
    card = persona_card(case)
    if card:
        return (card["voice"],)
    return tuple(dict.fromkeys(style for style in (case.dialogue_style, case.personality) if style))
