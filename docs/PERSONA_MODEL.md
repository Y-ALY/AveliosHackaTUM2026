# Persona model for unexpected questions

The case engine answers every question it recognises with authored text. A question it can't place
("Where did you grow up?", "What's the capital of France?") gets an authored puzzled reply or a personal
deflection. An optional OpenAI-compatible chat model can answer those instead, in character, from a fixed
persona card. Nothing else changes: facts, trust gates, exams and the debrief stay authored.

## Turn it on

Add to `.env` (read by `npm run dev` for both servers) and restart:

```
PATIENT_LLM_BASE_URL=http://127.0.0.1:11434/v1   # Ollama; LM Studio is :1234/v1
PATIENT_LLM_MODEL=llama3.2:3b
PATIENT_LLM_API_KEY=                              # needed for hosted endpoints
# PATIENT_LLM_TIMEOUT=4
# PATIENT_LLM_TEMPERATURE=0.6
```

Any endpoint that serves `POST {base}/chat/completions` works: OpenAI (`https://api.openai.com/v1`),
Gemini (`https://generativelanguage.googleapis.com/v1beta/openai`), OpenRouter, vLLM, Ollama, LM Studio.
Leave the base URL or model empty to turn it off.

## When the model is asked

Only for the parts of a turn that would otherwise get `confused` ("Sorry, what do you mean?") or `personal`
("Ha, why do you ask?"). Clinical questions the case doesn't author (family history, tetanus) keep the
authored "I'd have to check". Jargon, odd or rude remarks, small talk and facts keep their authored
lines. In "Hi! Where did you grow up?" the patient still says the authored "Hi." and the model answers
only the second part.

## What the model sees

`backend/improvise.py` builds one system prompt per turn:

1. **The persona card** from `shared/persona-cards.json`: name, how the patient talks, a few harmless
   background details, and how they behave while irritated. Cards hold no case facts. The case's own
   `personality` note is never sent, because it names gated details such as Nora's bakery shift.
2. **What the patient has already told the student**: the authored text of every fact revealed so far.
   Facts not yet revealed are never sent.
3. **A few authored lines** in this patient's (and mood's) wording, as a voice sample.
4. **Rules**: one or two sentences, no numbers, nothing about health, body, work, home, family, hobbies or
   worries beyond what was said, no advice, never admit being an AI, no stage directions.
5. The last six exchanges as chat history, then the student's words.

## The guard

Every reply is checked before the patient says it. It is dropped, and the authored line used, when it:

- is empty, longer than 30 words or 2 sentences, or has asterisks, brackets, links or unusual characters
- has a digit or a number word, or names a body part, symptom, injury, medicine, test, or anything about
  health or substances
- mentions work, home, family, hobbies, worries, or contact details
- mentions AI, models, prompts, simulations or acting
- uses a distinctive word from a fact the patient hasn't said yet (for Nora before trust: "bakery",
  "sister", "trays")

The guard is deliberately strict. A dropped reply costs only naturalness, never a fact. Rejections are
logged as `Improvised reply dropped (reason)`. A timeout or error also falls back.

The same question in the same state (case, mood, facts said, words) is answered the same way, so the
persona doesn't drift between attempts. Replies are marked `interpreter: "improvised"`. The eval auditor
accepts them as unauthored by design, but still checks them for leaks and contradictions.

## Editing a card

Keep background lines harmless and consistent with the case: no injury, health, work, home, hobby or
worry details, nothing the guard would block (`tests/test_improvise.py` checks this), and nothing that
hints at a gated fact. Voice and irritated lines describe how the patient talks, not what they know.
