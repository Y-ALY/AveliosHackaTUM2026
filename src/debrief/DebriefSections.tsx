import type { ReactNode } from 'react';
import type { Delivery, DialogueTurn, ExamAnalysis, FactAnalysis, FactItem, PlanScore, TrustPoint, TrustTimeline } from './analyze.js';
import type { CaseKey } from './caseKeys.js';
import PlanChoices from '../plan/PlanChoices';
import { askHint } from './askHints.js';
import type { CommunicationAnalysis } from './communication.js';

const topicLabel = (topic: string) => topic.replaceAll('_', ' ').replace(/^\w/, c => c.toUpperCase());
const deliveryLabel: Record<Delivery, string> = { played: 'spoken aloud', text: 'shown as text', cut_off: 'audio cut off', unconfirmed: 'audio unconfirmed' };

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="debrief-empty" role="status"><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function Section({ id, title, badge, wide, children }: { id: string; title: string; badge?: ReactNode; wide?: boolean; children: ReactNode }) {
  return <section id={id} className={`debrief-section${wide ? ' wide' : ''}`} aria-labelledby={`${id}-title`}>
    <div className="debrief-section-head"><h2 id={`${id}-title`}>{title}</h2>{badge}</div>
    <div className="debrief-section-body">{children}</div>
  </section>;
}

export const Tag = ({ tone = 'neutral', children }: { tone?: 'good' | 'bad' | 'warn' | 'neutral'; children: ReactNode }) =>
  <span className={`debrief-tag ${tone}`}>{children}</span>;

function FactRow({ item, caseId }: { item: FactItem; caseId?: string }) {
  const hint = item.status === 'missed' || item.status === 'not-asked' ? askHint(caseId, item.topic) : null;
  const tone = item.status === 'heard' ? 'found' : item.status === 'missed' ? 'missed' : item.status === 'not-asked' ? '' : 'warn';
  return <li className={tone}>
    <div className="debrief-row-head"><strong>{item.text == null ? `“${item.topic}”` : topicLabel(item.topic)}</strong>
      {item.expected && <Tag tone={item.status === 'heard' ? 'good' : item.status === 'missed' ? 'bad' : 'warn'}>expected</Tag>}
      {item.sequence != null && <span className="debrief-meta">turn {item.sequence}</span>}
      {item.delivery && item.status !== 'missed' && item.status !== 'not-asked' && <span className="debrief-meta">{deliveryLabel[item.delivery]}</span>}</div>
    {item.question && <p className="debrief-meta">You asked: “{item.question}”</p>}
    {item.status === 'heard' && item.said && <p className="debrief-quote">Patient: “{item.said}”</p>}
    {item.status === 'not-heard' && <p className="debrief-meta">The case service approved this fact. Playback of the full detail was unconfirmed.</p>}
    {item.status === 'asked' && item.said && <p className="debrief-quote">Patient: “{item.said}”</p>}
    {hint && <p className="debrief-ask">{hint.question && <><strong>Suggested question</strong> “{hint.question}”</>}
      {hint.minTrust != null && <span> The internal simulator threshold for this detail is {hint.minTrust}/100.</span>}</p>}
    {(item.status === 'missed' || item.status === 'not-asked') && item.text && <p className="debrief-quote">Case: “{item.text}”</p>}
  </li>;
}

function FactGroup({ id, title, hint, items, empty, caseId }: { id?: string; caseId?: string; title: string; hint?: string; items: FactItem[]; empty: string }) {
  return <div id={id}><h3>{title} ({items.length})</h3>{hint && <p className="debrief-meta">{hint}</p>}
    {items.length ? <ul className="debrief-list">{items.map(item => <FactRow key={`${item.status}:${item.topic}`} item={item} caseId={caseId} />)}</ul> : <p className="debrief-meta">{empty}</p>}</div>;
}

export function FindingsSection({ facts, unavailable, caseId, withdrawn }: { caseId?: string; facts: FactAnalysis | null; unavailable?: ReactNode; withdrawn?: boolean }) {
  return <Section wide id="debrief-findings" title="What the patient told you"
    badge={facts && facts.expected.total > 0 && <Tag tone={facts.missed.length ? 'warn' : 'good'}>{facts.expected.heard}/{facts.expected.total} {withdrawn ? 'assessed' : 'expected'} facts heard</Tag>}>
    {!facts ? <Empty title="No fact list for this session">{unavailable}</Empty> : <>
      <div className="debrief-columns">
        <FactGroup title="Heard" hint="Confirmed delivered: spoken aloud or shown in full." items={facts.heard} empty="No case fact was confirmed delivered." />
        {withdrawn
          ? <FactGroup title="Unassessed history" items={facts.unassessed.filter(item => item.expected)} empty="All expected topics were assessed." />
          : <FactGroup caseId={caseId} title="Missed" hint="Only facts the case author marked as expected can be missed." items={facts.missed} empty="No expected fact was missed." />}
        <FactGroup id="debrief-asked" title="Asked, not confirmed" hint="You asked, but the patient did not know, held back, or asked you to rephrase. Not counted as missed." items={facts.asked} empty="Every question you asked got an answer." />
        <FactGroup id="debrief-approved" title="Approved, not heard" hint="Tool results without confirmed audio (cut off or unconfirmed). Not counted as heard." items={facts.notHeard} empty="Every approved fact was confirmed delivered." />
      </div>
      {facts.notAsked.length > 0 && <details className="debrief-details"><summary>Other case details nobody asked about ({facts.notAsked.length}) · optional, not scored</summary>
        <ul className="debrief-list compact">{facts.notAsked.map(item => <FactRow key={item.topic} item={item} caseId={caseId} />)}</ul></details>}
    </>}
  </Section>;
}

export function ExamSection({ exams, unavailable, withdrawn }: { exams: ExamAnalysis | null; caseKey?: CaseKey; unavailable?: ReactNode; withdrawn?: boolean }) {
  const expected = exams?.expected ?? [];
  const done = expected.filter(item => item.done).length;
  return <Section id="debrief-exams" title="Exam actions"
    badge={!withdrawn && expected.length > 0 && <Tag tone={done === expected.length ? 'good' : 'warn'}>{done}/{expected.length} key exams</Tag>}>
    {!exams ? <Empty title="No backend exam history">{unavailable}</Empty> : <>
      <div><h3>Completed ({exams.performed.length})</h3>{exams.performed.length ? <ol className="debrief-list">{exams.performed.map(({ turn, key }) => <li key={turn.event_id} className={key ? 'found' : ''}>
        <div className="debrief-row-head"><strong>{turn.side} {turn.region} · {(turn.maneuver || turn.action).replaceAll('_', ' ')}</strong><span className="debrief-meta">turn {turn.sequence}</span>
          {turn.reply.pain_score != null && <Tag tone={turn.reply.pain_score >= 7 ? 'bad' : turn.reply.pain_score >= 4 ? 'warn' : 'neutral'}>pain {turn.reply.pain_score}/10</Tag>}</div>
        {(turn.finding || key?.finding) && <p>{turn.finding || key?.finding}</p>}
        <p className="debrief-quote">“{turn.reply.text}”</p></li>)}</ol>
        : <Empty title="No exam actions were recorded in this session." />}</div>
      {expected.some(item => !item.done) && <div><h3>{withdrawn ? 'Unassessed exams' : 'Key exams not performed'}</h3><ul className="debrief-list compact">{expected.filter(item => !item.done).map(({ key }) => <li key={key.id} className={withdrawn ? undefined : 'missed'}><strong>{key.label}</strong></li>)}</ul></div>}
    </>}
  </Section>;
}

export function PlanSection({ plan, score, caseKey, completed }: { completed?: number; plan: string; score: PlanScore | null; caseKey: CaseKey | undefined }) {
  return <Section id="debrief-plan" title="Plan score"
    badge={score && !score.empty && <Tag tone={score.percent >= 70 ? 'good' : score.percent >= 40 ? 'warn' : 'bad'}>{score.score}/{score.max} · {score.percent}%</Tag>}>
    {completed != null && <p className="debrief-meta">{completed}/4 plan sections completed</p>}
    <p className="debrief-provisional"><strong>Provisional teaching rubric.</strong> Case keywords earn the points below. Each distinct medication or referral marked wrong deducts one point. The minimum score is zero. Instructor review is pending.</p>
    {!score ? <Empty title="No rubric available." /> : score.empty ? <Empty title="No plan was written.">Write your assessment and next steps on the Plan screen to have it scored.</Empty> : <>
      <ul className="debrief-list compact">{score.items.map(item => <li key={item.id} className={item.met ? 'found' : 'missed'}>
        <div className="debrief-row-head"><strong>{item.label}</strong><Tag tone={item.met ? 'good' : 'bad'}>{item.met ? `+${item.weight}` : `0/${item.weight}`}</Tag></div>
        {item.met && <span className="debrief-meta">matched “{item.matched}”</span>}</li>)}</ul>
      {score.wrongChoices > 0 && <p>{score.coverage} points earned · {score.wrongChoices} {score.wrongChoices === 1 ? 'wrong choice' : 'wrong choices'} · final score {score.score}/{score.max}</p>}
      <PlanChoices caseId={caseKey?.caseId} plan={plan} />
      <details className="debrief-details"><summary>Your plan</summary><pre>{plan}</pre></details>
    </>}
  </Section>;
}

function TrustChart({ timeline }: { timeline: TrustTimeline }) {
  const W = 640, H = 170, P = 26;
  const series = [{ value: timeline.start ?? 0, point: null as TrustPoint | null }, ...timeline.points.map(point => ({ value: point.after, point }))];
  const x = (i: number) => P + (i * (W - 2 * P)) / Math.max(1, series.length - 1);
  const y = (v: number) => P + ((100 - v) * (H - 2 * P)) / 100;
  const path = series.map((s, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(s.value).toFixed(1)}`).join(' ');
  return <svg className="debrief-trust-chart" viewBox={`0 0 ${W} ${H}`} role="img"
    aria-label={`Internal trust metric went from ${timeline.start} to ${timeline.end} over ${timeline.points.length} scored turns, with ${timeline.drops.length} drop(s).`}>
    {[0, 50, 100].map(v => <g key={v}><line x1={P} x2={W - P} y1={y(v)} y2={y(v)} className="grid" /><text x={4} y={y(v) + 4}>{v}</text></g>)}
    <path d={path} className="line" />
    {series.map((s, i) => <circle key={i} cx={x(i)} cy={y(s.value)} r={s.point && s.point.delta < 0 ? 6 : 3.5} className={s.point && s.point.delta < 0 ? 'dot drop' : 'dot'} />)}
  </svg>;
}

function Snapshot({ point }: { point: TrustPoint }) {
  return <span className="debrief-meta">running {point.before} → {point.after}
    {point.disclosureTrust != null && <> · disclosure used {point.disclosureTrust}{point.disclosureTrust !== point.before ? ' (frozen at turn start, before delayed scoring)' : ' (frozen at turn start)'}</>}</span>;
}

export function TrustSection({ timeline }: { timeline: TrustTimeline }) {
  const { points, drops, flags } = timeline;
  return <Section wide id="debrief-trust" title="Trust timeline"
    badge={points.length > 0 && <Tag>{timeline.start} → {timeline.end}</Tag>}>
    <p className="debrief-provisional"><strong>Simulator metric.</strong> Trust shapes the patient's replies and reactions. The meter is optional during the consultation.
      {timeline.threshold == null
        ? ' No drop is labelled significant: the pilot run found no evidence for a cutoff (docs/eval/contextual/pilot-report.json), so every drop is listed with its recorded reason.'
        : ` Drops of ${timeline.threshold} or more are labelled significant (provisional threshold).`}</p>
    {!points.length ? <Empty title="No trust scores were recorded for this session.">Nothing in this session's log carries a trust score, so nothing is shown.</Empty> : <>
      {flags.length > 0 && <div><h3>Feedback ({flags.length})</h3><ol className="debrief-list">{flags.map(point => <li key={`flag:${point.t}`} className="warn">
        <div className="debrief-row-head"><strong>{point.feedbackFlag}</strong><span className="debrief-meta">about turn {point.feedbackTurn ?? point.turn}{point.feedbackTurn != null && point.feedbackTurn !== point.turn ? ` · noted at turn ${point.turn}` : ''}</span></div>
        {point.feedbackQuote && <p className="debrief-quote">You said: “{point.feedbackQuote}”</p>}
        {point.feedbackAction && <p className="debrief-quote">During the exam: {point.feedbackAction}</p>}</li>)}</ol></div>}
      <div><h3>Drops ({drops.length})</h3>{drops.length ? <ol className="debrief-list">{drops.map(point => <li key={point.t} className="missed">
        <div className="debrief-row-head"><Tag tone="bad">{point.delta}</Tag>{point.significant && <Tag tone="bad">significant</Tag>}<span className="debrief-meta">turn {point.turn}{point.source ? ` · scored by ${point.source === 'mock' ? 'communication rules' : point.source}` : ''}</span></div>
        {point.action ? <p className="debrief-quote">During the exam: {point.action}</p>
          : <p className="debrief-quote">You said: “{point.quote ?? 'No student words were logged for this turn.'}”</p>}
        <p><strong>Reason:</strong> {point.reason ?? 'No reason was recorded for this change.'}</p>
        {!!point.heldBack?.length && <p className="debrief-cost"><strong>What it cost:</strong> after this, the patient held back{' '}
          {point.heldBack.map((item, index) => <span key={item.fact}>{index ? ', ' : ''}<strong>{item.fact.replaceAll('_', ' ')}</strong> (turn {item.turn}
            {item.laterShared ? ', shared later' : ', never shared'})</span>)}.</p>}
        <Snapshot point={point} /></li>)}</ol>
        : <p className="debrief-meta">No turn lowered trust.</p>}</div>
      <details className="debrief-details"><summary>Full timeline ({points.length} scored turns)</summary>
        <TrustChart timeline={timeline} />
        <ol className="debrief-list compact">{points.map(point => <li key={point.t}>
          <div className="debrief-row-head"><Tag tone={point.delta > 0 ? 'good' : point.delta < 0 ? 'bad' : 'neutral'}>{point.delta > 0 ? '+' : ''}{point.delta}</Tag><span className="debrief-meta">turn {point.turn}</span><span className="debrief-quote">{point.action ?? `“${point.quote ?? '—'}”`}</span></div>
          {point.reason && <span className="debrief-meta">{point.reason}</span>}<Snapshot point={point} /></li>)}</ol>
      </details>
    </>}
  </Section>;
}

const pct = (ratio: number | null) => ratio == null ? '—' : `${Math.round(ratio * 100)}%`;

function Quotes({ items }: { items: string[] }) {
  return items.length ? <ul className="debrief-list compact">{items.map(q => <li key={q}><span className="debrief-quote">“{q}”</span></li>)}</ul> : null;
}

export function CommunicationDeductions({ turns }: { turns: DialogueTurn[] }) {
  const incidents = turns.flatMap(turn => turn.communication_incident ? [{ turn, incident: turn.communication_incident }] : []);
  const count = incidents.reduce((total, { incident }) => total + incident.points, 0);
  return <Section id="debrief-deductions" title={`${count} communication deduction${count === 1 ? '' : 's'}`}>
    {incidents.length > 0 && <>
      <ul className="debrief-list compact">{incidents.map(({ turn, incident }) => <li key={turn.sequence}>
        <strong>{incident.reason === 'insult' ? 'Direct insult' : 'Pressure after a refusal'}</strong>
        <p className="debrief-quote">“{incident.quote}”</p>
        <a href={`#debrief-exchange-${turn.sequence}`}>View exchange {turn.sequence}</a>
      </li>)}</ul>
      {incidents.map(({ turn }) => <article key={turn.sequence} id={`debrief-exchange-${turn.sequence}`}>
        <h3>Exchange {turn.sequence}</h3>
        <p>Student · {turn.student_text}</p>
        <p>Patient · {turn.reply.text}</p>
      </article>)}
    </>}
  </Section>;
}

export function CommunicationSection({ analysis }: { analysis: CommunicationAnalysis | null }) {
  if (!analysis) return <Section wide id="debrief-communication" title="How you asked"><Empty title="No student questions were recorded.">Ask the patient something during the interview to get communication scores.</Empty></Section>;
  const { questions, empathy, jargon, judging, stacked, tips } = analysis;
  const openTone = questions.openRatio == null ? 'neutral' : questions.openRatio >= .4 ? 'good' : questions.openRatio >= .2 ? 'warn' : 'bad';
  return <Section wide id="debrief-communication" title="How you asked" badge={<Tag>rule-based · {analysis.turns} turns</Tag>}>
    <div className="debrief-comm-stats">
      <div><span>Open questions</span><strong>{questions.open}<small>/{questions.total}</small></strong><Tag tone={openTone}>{pct(questions.openRatio)} open</Tag></div>
      <div><span>Specific concerns acknowledged</span><strong>{empathy.count}</strong><Tag tone="neutral">recorded by the scorer</Tag></div>
      <div><span>Unexplained jargon</span><strong>{jargon.count}</strong><Tag tone={jargon.count ? 'bad' : 'good'}>{jargon.count ? 'terms to explain' : 'plain language'}</Tag></div>
      <div><span>Judging or rushing</span><strong>{judging.count}</strong><Tag tone={judging.count ? 'bad' : 'good'}>{judging.count ? 'lines to rephrase' : 'none'}</Tag></div>
    </div>
    <h3>What to work on</h3>
    <ul className="debrief-tips">{tips.map(tip => <li key={tip}>{tip}</li>)}</ul>
    <div className="debrief-columns">
      <div><h3>Open questions ({questions.open})</h3>{questions.openExamples.length ? <Quotes items={questions.openExamples} /> : <p className="debrief-meta">None. Try “What happened?” or “Tell me about the pain.”</p>}</div>
      <div><h3>Closed questions ({questions.closed})</h3>{questions.closedExamples.length ? <Quotes items={questions.closedExamples} /> : <p className="debrief-meta">None.</p>}</div>
      {empathy.count > 0 && <div><h3>Concerns you checked with the patient</h3><Quotes items={empathy.examples} /></div>}
      {jargon.count > 0 && <div><h3>Terms to explain</h3><ul className="debrief-list compact">{jargon.terms.map(({ term, quote }) => <li key={term} className="missed"><strong>{term}</strong><span className="debrief-quote">“{quote}”</span></li>)}</ul></div>}
      {judging.count > 0 && <div><h3>Lines to rephrase</h3><Quotes items={judging.examples} /></div>}
      {stacked.count > 0 && <div><h3>Several questions at once ({stacked.count})</h3><Quotes items={stacked.examples} /></div>}
    </div>
  </Section>;
}
