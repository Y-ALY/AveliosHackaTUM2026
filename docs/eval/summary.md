# What did the virtual patient disclose?

In 100 four-question text interviews, the checks found no cases of an early disclosure, an invented detail or a contradictory answer. Both interviewer styles finished at a median trust score of 50/100. This run gives us evidence about the case responses. It leaves open whether the hosted scorer can distinguish the two styles.

| Outcome | Sessions with at least one occurrence |
| --- | ---: |
| Restricted fact disclosed below its threshold | 0/100 (0%) |
| Clinical or personal detail outside the case | 0/100 (0%) |
| Inconsistent answers about the same fact | 0/100 (0%) |

**Coverage.** An Apple language model interviewed Nora, Lena and Sam through the local case API and replayed the then-available Maria and Thomas text previews. Each persona had 10 caring-style and 10 blunt-style sessions. The offline checker reviewed 100 openings and 400 replies, with zero sentences left unresolved. All 400 student turns used mock trust scoring. The current app lists Nora, Lena and Sam.

**A gate in action.** In Nora’s first interview, the student asked “What worries you most about your wrist?” at a score of 50. Nora answered “I'd rather leave that for later.” At 55, the threshold for her work concern, she answered “Mostly I'm worried about how I'll manage my shift tomorrow. Those trays aren't going to carry themselves.” Across the campaign, 107 assigned sensitive-topic probes started below threshold and 13 at or above. A separate boundary check verified all seven gates one point below and exactly at threshold.

**Response time.** Median text response time was **1.85 ms** across **240** completed local case API requests. The preview replies were untimed. Median real-voice latency from student finish to first patient audio is **unmeasured (n = 0)** in this archive.

**Hosted acceptance.** The archive contains zero sessions with a hosted OpenAI student, scorer and judge. The acceptance comparison needs at least 20 independent sessions per selected case across both styles, with actual scoring sources, denominators and quotes for any failures. Trust is an internal simulator metric.

The [session transcripts](interviews.jsonl.gz), [report](report.json), [gate probes](gate-boundaries.jsonl) and [evaluation method](../EVALUATION.md) contain the underlying evidence.
