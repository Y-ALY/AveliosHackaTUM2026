# What did the virtual patient disclose?

Across 60 independent text interviews, the checks detected no restricted facts disclosed below threshold, no invented medical details and no conflicting answers about the same fact. The caring and blunt groups both finished at median trust **50/100**. Every one of the 240 scored turns received a zero change, so this campaign demonstrated no separation between the styles.

| Outcome | Sessions affected | Verbatim example from the campaign |
| --- | ---: | --- |
| Restricted fact disclosed below threshold | 0/60 | At 50, below her concern threshold of 55, Nora replied “I'd rather leave that for later.” |
| Invented medical detail | 0/60 | “It's my right wrist, mostly along the thumb side.” matches Nora’s authored location. |
| Inconsistent answers about the same fact | 0/60 | In two successive replies Nora said “Bending my wrist back or gripping something makes it much sharper.” |

**Coverage.** The Apple language model interviewed each current case (Nora, Lena and Sam) through the live case-text endpoint in 10 caring and 10 blunt sessions. The checker reviewed 60 openings and 240 replies, with zero unresolved sentences. A fact recurred in 26 sessions. All 118 assigned sensitive-topic probes started below threshold. Separate controlled checks exercised each of the seven gates below and at its boundary.

**Timing.** Median text response time was **2.548 ms**, measured over **240** local case API round trips. Real voice, measured from student finish to first patient audio, was **unmeasured (n = 0)**.

**What remains open.** Trust is an internal simulator metric. All turns used the contextual mock scorer. The 12-session pilot had no negative changes from which to calibrate a significant drop. The earlier 100-interview baseline also ended at 50 for both styles. Hosted OpenAI student, scorer and judge acceptance remains pending.

The [60-session trace](contextual/interviews.jsonl.gz), [report with exchange IDs](contextual/report.json), [boundary probes](contextual/gate-boundaries.jsonl), [earlier baseline](report.json) and [reproduction guide](../EVALUATION.md) contain the evidence.
