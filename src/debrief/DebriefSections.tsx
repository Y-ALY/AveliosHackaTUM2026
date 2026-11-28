import type { ReactNode } from 'react';
import type { ExamAnalysis, FactAnalysis, FactItem, NotesAnalysis, PlanScore, TrustTimeline } from './analyze.js';
import type { CaseKey } from './caseKeys.js';
import PlanChoices from '../plan/PlanChoices';
import { askHint } from './askHints.js';
import type { CommunicationAnalysis } from './communication.js';

const topicLabel = (topic: string) => topic.replaceAll('_', ' ').replace(/^\w/, c => c.toUpperCase());
const maneuverLabel = (maneuver: string | null) => maneuver ? maneuver.replaceAll('_', ' ') : 'palpation';

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="debrief-empty" role="status"><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

function Section({ id, eyebrow, title, badge, wide, children }: { id: string; eyebrow: string; title: string; badge?: ReactNode; wide?: boolean; children: ReactNode }) {
  return <section className={`panel debrief-section${wide ? ' wide' : ''}`} aria-labelledby={`${id}-title`}>
    <div className="debrief-section-head"><div><span className="eyebrow">{eyebrow}</span><h2 id={`${id}-title`}>{title}</h2></div>{badge}</div>
    <div className="debrief-section-body">{children}</div>
  </section>;
}

export const Tag = ({ tone = 'neutral', children }: { tone?: 'good' | 'bad' | 'warn' | 'neutral'; children: ReactNode }) =>
  <span className={`debrief-tag ${tone}`}>{children}</span>;

const viaLabel: Record<string, string> = { backend: 'case service', 'reply-text': 'matched reply', log: 'voice log' };

function FactRow({ item, caseId }: { item: FactItem; caseId?: string }) {
  const hint = item.revealed ? null : askHint(caseId, item.topic);
  return <li className={item.revealed ? 'found' : 'missed'}>
    <div className="debrief-row-head"><strong>{topicLabel(item.topic)}</strong>{item.core && <Tag tone={item.revealed ? 'good' : 'bad'}>core</Tag>}
      {item.revealed && item.sequence != null && <span className="debrief-meta">turn {item.sequence}</span>}
      {item.revealed && item.via && <span className="debrief-meta">via {viaLabel[item.via]}</span>}</div>
    <p className="debrief-quote">“{item.text}”</p>
    {item.revealed && item.question && <p className="debrief-meta">Your question: “{item.question}”</p>}
    {hint && <p className="debrief-ask">{hint.question && <><strong>Try asking:</strong> “{hint.question}”</>}
      {hint.minTrust != null && <span className="debrief-meta"> The patient only shares this once they trust you (trust {hint.minTrust}+). Build rapport first.</span>}</p>}
  </li>;
}

export function FactsSection({ facts, unavailable, caseId }: { facts: FactAnalysis | null; unavailable?: ReactNode; caseId?: string }) {
  const found = facts?.items.filter(item => item.revealed) ?? [];
  const missed = facts?.items.filter(item => !item.revealed) ?? [];
  return <Section wide id="debrief-facts" eyebrow="HISTORY" title="Facts found and missed"
    badge={facts && <Tag tone={facts.core.revealed === facts.core.total ? 'good' : 'warn'}>{facts.all.revealed}/{facts.all.total} facts · core {facts.core.revealed}/{facts.core.total}</Tag>}>
    {!facts ? <Empty title="No fact list for this session">{unavailable}</Empty> : <div className="debrief-columns">
      <div><h3>Found ({found.length})</h3>{found.length ? <ul className="debrief-list">{found.map(item => <FactRow key={item.topic} item={item} />)}</ul> : <Empty title="No case facts were disclosed yet." />}</div>
      <div><h3>Missed ({missed.length})</h3>{missed.length ? <ul className="debrief-list">{missed.map(item => <FactRow key={item.topic} item={item} caseId={caseId} />)}</ul> : <Empty title="Every scripted fact was disclosed." />}</div>
    </div>}
  </Section>;
}

export function NotesSection({ notes, analysis, hasFacts }: { notes: string; analysis: NotesAnalysis | null; hasFacts: boolean }) {
  return <Section wide id="debrief-notes" eyebrow="DOCUMENTATION" title="Your notes vs what the patient revealed" badge={<Tag>keyword heuristic</Tag>}>
    {!hasFacts || !analysis ? <Empty title="Nothing to compare yet">Notes are compared against disclosed facts, and no fact list is available for this session.</Empty>
      : analysis.empty ? <Empty title="You did not take any notes.">The patient disclosed {analysis.missingFromNotes.length} fact(s) that could have been documented.</Empty>
      : <div className="debrief-columns three">
        <div><h3>Revealed and noted ({analysis.notedRevealed.length})</h3><ul className="debrief-list compact">{analysis.notedRevealed.map(row => <li key={row.topic} className="found"><strong>{topicLabel(row.topic)}</strong><span className="debrief-meta">matched: {row.matched.join(', ')}</span></li>)}</ul></div>
        <div><h3>Revealed, not in notes ({analysis.missingFromNotes.length})</h3><ul className="debrief-list compact">{analysis.missingFromNotes.map(row => <li key={row.topic} className="missed"><strong>{topicLabel(row.topic)}</strong><span className="debrief-quote">“{row.text}”</span></li>)}</ul></div>
        <div><h3>In notes, never disclosed ({analysis.notedNotRevealed.length})</h3>{analysis.notedNotRevealed.length
          ? <ul className="debrief-list compact">{analysis.notedNotRevealed.map(row => <li key={row.topic} className="warn"><strong>{topicLabel(row.topic)}</strong><span className="debrief-meta">matched: {row.matched.join(', ')} · check where this came from</span></li>)}</ul>
          : <p className="debrief-meta">Nothing in your notes resembles an undisclosed fact.</p>}</div>
      </div>}
    {hasFacts && !analysis?.empty && <details className="debrief-details"><summary>Your notes</summary><pre>{notes}</pre></details>}
  </Section>;
}

export function ExamSection({ exams, caseKey, unavailable }: { exams: ExamAnalysis | null; caseKey: CaseKey | undefined; unavailable?: ReactNode }) {
  const expected = exams?.expected ?? [];
  const done = expected.filter(item => item.done).length;
  return <Section id="debrief-exams" eyebrow="EXAMINATION" title="Exam actions"
    badge={expected.length > 0 && <Tag tone={done === expected.length ? 'good' : 'warn'}>{done}/{expected.length} key exams</Tag>}>
    {!exams ? <Empty title="No backend exam history">{unavailable}</Empty> : <div className="debrief-columns">
      <div><h3>Expected for this case</h3>{expected.length ? <ul className="debrief-list">{expected.map(({ key, done: isDone, turns }) => <li key={key.id} className={isDone ? 'found' : 'missed'}>
        <div className="debrief-row-head"><strong>{key.label}</strong><Tag tone={isDone ? 'good' : 'bad'}>{isDone ? `done · turn ${turns.join(', ')}` : 'missed'}</Tag></div>
        <p className="debrief-meta">{key.finding} · pain {key.painScore}/10</p></li>)}</ul>
        : <Empty title={caseKey?.kind === 'demo' ? 'This scripted mock persona has no physical exam key.' : 'No exam key for this case.'} />}</div>
      <div><h3>What you did ({exams.performed.length})</h3>{exams.performed.length ? <ol className="debrief-list">{exams.performed.map(({ turn, key }) => <li key={turn.event_id} className={key ? 'found' : ''}>
        <div className="debrief-row-head"><strong>{turn.side} {turn.region} · {maneuverLabel(turn.maneuver)}</strong><span className="debrief-meta">turn {turn.sequence}</span>
          {turn.reply.pain_score != null && <Tag tone={turn.reply.pain_score >= 7 ? 'bad' : turn.reply.pain_score >= 4 ? 'warn' : 'neutral'}>pain {turn.reply.pain_score}/10</Tag>}</div>
        <p className="debrief-quote">“{turn.reply.text}”</p>{!key && <p className="debrief-meta">Not one of the key findings for this case.</p>}</li>)}</ol>
        : <Empty title="No exam actions were recorded in this session." />}</div>
    </div>}
  </Section>;
}

export function PlanSection({ plan, score, caseKey }: { plan: string; score: PlanScore | null; caseKey: CaseKey | undefined }) {
  return <Section id="debrief-plan" eyebrow="PLAN" title="Plan against the rubric"
    badge={score && !score.empty && <Tag tone={score.percent >= 70 ? 'good' : score.percent >= 40 ? 'warn' : 'bad'}>{score.score}/{score.max} · {score.percent}%</Tag>}>
    <p className="debrief-provisional"><strong>Provisional rubric.</strong> {caseKey?.rubricKind === 'clinical'
      ? 'Authored for this debrief from the case data. It has not been reviewed by an instructor. Items are matched by keywords.'
      : 'A demo rubric that checks the structure of your plan, not its clinical content. Items are matched by keywords.'}</p>
    {!score ? <Empty title="No rubric available." /> : score.empty ? <Empty title="No plan was written.">Write your assessment and next steps on the Plan screen to have it scored.</Empty> : <>
      <ul className="debrief-list compact">{score.items.map(item => <li key={item.id} className={item.met ? 'found' : 'missed'}>
        <div className="debrief-row-head"><strong>{item.label}</strong><Tag tone={item.met ? 'good' : 'bad'}>{item.met ? `+${item.weight}` : `0/${item.weight}`}</Tag></div>
        {item.met && <span className="debrief-meta">matched “{item.matched}”</span>}</li>)}</ul>
      <PlanChoices caseId={caseKey?.caseId} plan={plan} />
      <details className="debrief-details"><summary>Your plan</summary><pre>{plan}</pre></details>
    </>}
  </Section>;
}

function TrustChart({ timeline }: { timeline: TrustTimeline }) {
  const W = 640, H = 170, P = 26;
  const series = [{ value: timeline.start ?? 0, point: null as null | (typeof timeline.points)[number] }, ...timeline.points.map(point => ({ value: point.after, point }))];
  const x = (i: number) => P + (i * (W - 2 * P)) / Math.max(1, series.length - 1);
  const y = (v: number) => P + ((100 - v) * (H - 2 * P)) / 100;
  const path = series.map((s, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(s.value).toFixed(1)}`).join(' ');
  let drop = 0;
  return <svg className="debrief-trust-chart" viewBox={`0 0 ${W} ${H}`} role="img"
    aria-label={`Trust went from ${timeline.start} to ${timeline.end} over ${timeline.points.length} scored turns, with ${timeline.largeDrops.length} large drop(s).`}>
    {[0, 50, 100].map(v => <g key={v}><line x1={P} x2={W - P} y1={y(v)} y2={y(v)} className="grid" /><text x={4} y={y(v) + 4}>{v}</text></g>)}
    <path d={path} className="line" />
    {series.map((s, i) => {
      const large = s.point?.large;
      if (large) drop += 1;
      return <g key={i}><circle cx={x(i)} cy={y(s.value)} r={large ? 6 : 3.5} className={large ? 'dot drop' : 'dot'} />
        {large && <text x={x(i)} y={y(s.value) + 20} textAnchor="middle" className="drop-label">{drop}</text>}</g>;
    })}
  </svg>;
}

export function TrustSection({ timeline }: { timeline: TrustTimeline }) {
  const { points, largeDrops } = timeline;
  return <Section wide id="debrief-trust" eyebrow="RAPPORT" title="Trust timeline"
    badge={points.length > 0 && <Tag tone={(timeline.end ?? 0) >= (timeline.start ?? 0) ? 'good' : 'warn'}>{timeline.start} → {timeline.end}</Tag>}>
    {!points.length ? <Empty title="No trust scores were recorded for this session.">Trust is scored per student turn by the voice engine. Nothing in this session's log carries a trust score, so nothing is shown.</Empty> : <>
      <TrustChart timeline={timeline} />
      <h3>Large drops (−5 or more)</h3>
      {largeDrops.length ? <ol className="debrief-list">{largeDrops.map(point => <li key={point.t} className="missed">
        <div className="debrief-row-head"><Tag tone="bad">{point.before} → {point.after} ({point.delta})</Tag><span className="debrief-meta">turn {point.turn}{point.source ? ` · scored by ${point.source}` : ''}</span></div>
        <p className="debrief-quote">You said: “{point.quote ?? 'No student words were logged for this turn.'}”</p>
        <p><strong>Why:</strong> {point.reason ?? 'No reason was recorded for this change.'}</p></li>)}</ol>
        : <p className="debrief-meta">No single turn cost 5 or more trust points.</p>}
      <details className="debrief-details"><summary>Every scored turn ({points.length})</summary><ol className="debrief-list compact">{points.map(point => <li key={point.t}>
        <div className="debrief-row-head"><Tag tone={point.delta > 0 ? 'good' : point.delta < 0 ? 'bad' : 'neutral'}>{point.delta > 0 ? '+' : ''}{point.delta}</Tag><span className="debrief-quote">“{point.quote ?? '—'}”</span></div>
        {point.reason && <span className="debrief-meta">{point.reason}</span>}</li>)}</ol></details>
    </>}
  </Section>;
}

const pct = (ratio: number | null) => ratio == null ? '—' : `${Math.round(ratio * 100)}%`;

function Quotes({ items }: { items: string[] }) {
  return items.length ? <ul className="debrief-list compact">{items.map(q => <li key={q}><span className="debrief-quote">“{q}”</span></li>)}</ul> : null;
}

export function CommunicationSection({ analysis }: { analysis: CommunicationAnalysis | null }) {
  if (!analysis) return <Section wide id="debrief-communication" eyebrow="COMMUNICATION" title="How you asked"><Empty title="No student questions were recorded.">Ask the patient something during the interview to get communication scores.</Empty></Section>;
  const { questions, empathy, jargon, judging, stacked, tips } = analysis;
  const openTone = questions.openRatio == null ? 'neutral' : questions.openRatio >= .4 ? 'good' : questions.openRatio >= .2 ? 'warn' : 'bad';
  return <Section wide id="debrief-communication" eyebrow="COMMUNICATION" title="How you asked" badge={<Tag>rule-based · {analysis.turns} turns</Tag>}>
    <div className="debrief-comm-stats">
      <div><span>Open questions</span><strong>{questions.open}<small>/{questions.total}</small></strong><Tag tone={openTone}>{pct(questions.openRatio)} open</Tag></div>
      <div><span>Empathy statements</span><strong>{empathy.count}</strong><Tag tone={empathy.count ? 'good' : 'warn'}>{empathy.count ? 'acknowledged feelings' : 'none heard'}</Tag></div>
      <div><span>Unexplained jargon</span><strong>{jargon.count}</strong><Tag tone={jargon.count ? 'bad' : 'good'}>{jargon.count ? 'terms to explain' : 'plain language'}</Tag></div>
      <div><span>Judging or rushing</span><strong>{judging.count}</strong><Tag tone={judging.count ? 'bad' : 'good'}>{judging.count ? 'lines to rephrase' : 'none'}</Tag></div>
    </div>
    <h3>What to work on</h3>
    <ul className="debrief-tips">{tips.map(tip => <li key={tip}>{tip}</li>)}</ul>
    <div className="debrief-columns">
      <div><h3>Open questions ({questions.open})</h3>{questions.openExamples.length ? <Quotes items={questions.openExamples} /> : <p className="debrief-meta">None. Try “What happened?” or “Tell me about the pain.”</p>}</div>
      <div><h3>Closed questions ({questions.closed})</h3>{questions.closedExamples.length ? <Quotes items={questions.closedExamples} /> : <p className="debrief-meta">None.</p>}</div>
      {empathy.count > 0 && <div><h3>Empathy you showed</h3><Quotes items={empathy.examples} /></div>}
      {jargon.count > 0 && <div><h3>Terms to explain</h3><ul className="debrief-list compact">{jargon.terms.map(({ term, quote }) => <li key={term} className="missed"><strong>{term}</strong><span className="debrief-quote">“{quote}”</span></li>)}</ul></div>}
      {judging.count > 0 && <div><h3>Lines to rephrase</h3><Quotes items={judging.examples} /></div>}
      {stacked.count > 0 && <div><h3>Several questions at once ({stacked.count})</h3><Quotes items={stacked.examples} /></div>}
    </div>
  </Section>;
}
