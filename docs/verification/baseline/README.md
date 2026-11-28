# Baseline reproduction

Chromium rendered the original app at commit `86e1847` at 1440 px and 390 px. Both face and exam requested `/assets/adult-exam-v1.glb` and returned HTTP 200. The viewer reached its ready state. The screen showed the procedural proxy in both views.

| View | 1440 px | 390 px |
| --- | --- | --- |
| Face | [Screenshot](nora-face-1440.png) | [Screenshot](nora-face-390.png) |
| Body | [Screenshot](nora-body-1440.png) | [Screenshot](nora-body-390.png) |

In **Case text**, the keyboard submitted directly to FastAPI and displayed the authored adapter reply. These were observed on both viewport widths.

| Learner input | Baseline reply |
| --- | --- |
| “What were you doing just before you put your hand out?” | “Could you ask that another way?” |
| “Tell me about your work and allergies.” | Bakery work, handedness and no known allergies |
| “What time did this start?” | Yesterday evening, with immediate pain and morning aching |
| Front torso click | Recorded a midline palpation and displayed “I can feel you pressing, but that doesn't hurt.” |

The body click ran a canvas raycast and converted the hit to the GLB root frame. The UI immediately posted the click to `/exams`. Selection and explicit question references were absent from that call path. The original scripted hook chose one fixed timing answer for a typed turn, regardless of the learner's wording, and the original Realtime route required a configured provider key. The uncredentialed baseline did not exercise that route through a microphone or speaker. The current screenshots and browser verification are in [the upgrade verification matrix](../README.md).
