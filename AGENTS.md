# Avelios team guidance

## Patient personas

Use these design decisions when working on patient dialogue, demo cases, or teacher authoring. The teacher workflow below describes the intended feature.

- **Demo patients.** Give each named patient a saved persona card. Reuse that card every time the demo runs. Wording can vary while the patient's character stays recognizable.
- **Teacher-created patients.** After choosing a clinical case, the teacher can use **Randomise persona** to generate a card. Vary how much the patient says, how nervous they sound, and how readily they volunteer information they are allowed to share. Let the teacher preview, edit, reroll, and save the card. Students assigned that patient encounter the saved version.
- **Case facts and scoring.** The case supplies symptoms, history, disclosure conditions, and the scoring rubric. The card shapes how the patient expresses an allowed answer. For example, a reserved Nora might say “My wrist hurts.” A talkative Nora can express the same fact at greater length. Both draw from the facts the case allows at that turn.
- **API and conversation history.** Personas can share a model, API endpoint, and server-side credential. At the start of each consultation, bind the selected case and saved persona to a fresh session. Use that card, the facts available at the current turn, and only that encounter's history throughout the conversation.

Randomisation defaults to teacher authoring. A student-controlled **New variation** for independent practice remains an open product decision.

If this checkout contains `AGENTS.local.md`, also read it for role-specific guidance.
