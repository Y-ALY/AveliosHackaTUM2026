You are reviewing the UI copy (every visible label) of a medical-education web app before it is built. Read `labels-v7c.json` in this directory. It lists, per screen, each visible text string, its rendered size in px at a 1440px screen, and the CSS role.

Product context:
- A virtual-patient trainer for medical students (hackathon project for Avelios, a German hospital-software company). The student interviews a 3D patient by voice or text (Talk), examines the body (Examine), writes a plan (Plan), then reviews a debrief (Debrief).
- The interview language is English. The UI must be in ONE language: English. The Plan and Debrief screens imitate German practice software (Praxissoftware: patient chart with typed entries, ICD-10-GM coding with certainty and side markers, e-prescription, referral form), but every label must be English. Recognised standards such as ICD-10-GM codes may stay.
- Type scale rule (hard): only 13 (label: semibold, muted, sentence case), 16 (body and every control), 20 (names, card titles, key numbers), 24 (patient speech only), 36 (one display element per screen).
- The "Type scale" screen is a specimen, not product UI; ignore its explanatory Chinese text but check its English.
- Ignore the sample patient content (names, quotes, clinical facts). Review only UI labels, headings, buttons, tabs, hints, column headers, badges and status words.

Report, as a Markdown table, every problem you find with these columns: Screen | Current text | Problem | Suggested text. Look for:
1. Any non-English word (German, Chinese) or mixed-language label.
2. Inconsistent terms for the same thing across screens (e.g. Log vs Transcript, Findings vs Exam, Plan vs Chart).
3. Inconsistent capitalisation (sentence case is the rule), punctuation, separators (· vs - vs /), and abbreviation style.
4. Labels that are unclear to a 3rd-year medical student, too long, or jargon that is not standard English clinical usage.
5. A size that breaks the type-scale rule for its role.
Then give a short list of the 5 most important fixes. Be concrete and terse. Do not edit any files.
