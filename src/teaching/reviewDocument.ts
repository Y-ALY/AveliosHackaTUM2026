// The consultation review as data, and as a downloadable PDF. Shared by the teacher's review and the student's copy,
// so both download the same document.
import type { Board } from './Whiteboard';
import type { CommunicationIncident, Session } from '../encounter/api';
import type { EvaluationPayload, TranscriptRef } from '../encounter/evaluation';
import { overallGrade, bandRanges, type Criterion } from '../../shared/grading.js';
import type { TranscriptAnnotation } from './TranscriptLine';
import { analyzeCues, CUE_LABELS, type PatientCue } from '../debrief/cues';

export interface ReviewSubmission {
  student: string;
  submitted_at: string;
  session: Session;
  diagnosis: string;
  clinical_reasoning?: string;
  expected_diagnosis: string;
  notes: string;
  plan: string;
  transcript_refs?: TranscriptRef[] | null;
}
export interface TurnFeedback { mark: 'good' | 'improve' | null; note: string; quote?: string }
/** Only the rubric scores are stored. The overall grade follows from them (and, later, any penalty). */
export interface Grade { scores: Partial<Record<Criterion, number>> }
export interface Feedback {
  ai_draft?: boolean;
  went_well: string; to_improve: string; notes: string; turns: Record<string, TurnFeedback>;
  board?: Board; annotations: TranscriptAnnotation[]; grade: Grade;
  /** Turns whose recorded communication deduction the teacher judged a false positive. */
  dismissed_penalties?: number[];
}

export const incidentReason = (incident: CommunicationIncident) =>
  incident.reason === 'insult' ? 'insulted the patient' : 'pressed the patient after a refusal';

/** Communication deductions for this consultation: recorded incidents, minus any the teacher dismissed. */
export function communicationPenalties(submission: ReviewSubmission, feedback: Pick<Feedback, 'dismissed_penalties'>) {
  const dismissed = new Set(feedback.dismissed_penalties ?? []);
  const incidents = submission.session.history.flatMap(turn => turn.communication_incident
    ? [{ sequence: turn.sequence, incident: turn.communication_incident, dismissed: dismissed.has(turn.sequence) }] : []);
  const points = incidents.reduce((total, item) => total + (item.dismissed ? 0 : item.incident.points || 1), 0);
  return { incidents, points };
}

/** Set when the patient ended the consultation early. */
export const withdrawalOf = (submission: ReviewSubmission) =>
  submission.session.withdrawal ?? null;
/** The case key the teacher compares against, with the saved feedback. */
export interface Review {
  evaluation?: EvaluationPayload | null;
  unheard_cues?: { id: string; cue_type: 'clinical' | 'patient'; trigger: string }[];
  facts: Record<string, string>;
  expected_facts: string[];
  diagnosis: string;
  prepared_exams: { id: string; label: string; finding: string }[];
  asides?: string[];
  feedback: (Feedback & { updated_at: string; sent_at?: string | null }) | null;
}

export const CRITERIA: { key: Criterion; label: string; description: string }[] = [
  { key: 'history', label: 'History taking', description: 'Covered the key facts in a logical order.' },
  { key: 'communication', label: 'Communication and empathy', description: 'Open questions, listening, acknowledging concerns.' },
  { key: 'examination', label: 'Examination', description: 'Chose and performed the relevant examinations.' },
  { key: 'reasoning', label: 'Clinical reasoning', description: 'Diagnosis and plan follow from the findings.' },
];

export const topicLabel = (key: string) => key.replaceAll('_', ' ').replace(/^\w/, letter => letter.toUpperCase());
export const submittedLabel = (date: string) => new Date(date).toLocaleString([], { dateStyle: 'long', timeStyle: 'short' });

type FactStatus = 'found' | 'missed' | 'unconfirmed' | 'unassessed';

/** What the summary box reports: the case checklist and examinations not performed. */
export function summarise(submission: ReviewSubmission, review: Pick<Review, 'facts' | 'expected_facts' | 'prepared_exams' | 'asides'> | undefined) {
  const { history } = submission.session;
  const { patient: cues, clinical } = reviewCues(submission, review);
  const expected = review?.expected_facts ?? [];
  const assessment = new Map<string, FactStatus>();
  for (const cue of clinical.caught) assessment.set(cue.topic, 'found');
  for (const cue of clinical.missed) assessment.set(cue.topic, 'missed');
  for (const cue of clinical.unconfirmed) assessment.set(cue.topic, 'unconfirmed');
  for (const cue of clinical.unassessed) assessment.set(cue.topic, 'unassessed');
  const fallback = submission.transcript_refs == null && !withdrawalOf(submission) ? 'missed' : 'unassessed';
  const checklist = expected.map(topic => ({ topic, status: assessment.get(topic) ?? fallback }));
  const topicsWith = (status: FactStatus) => checklist.filter(fact => fact.status === status).map(fact => fact.topic);
  const missed = topicsWith('missed');
  const checklistDetails = [
    { label: 'Missed', topics: missed },
    { label: 'Delivery unconfirmed', topics: topicsWith('unconfirmed') },
    { label: 'Not assessed', topics: topicsWith('unassessed') },
  ].filter(({ topics }) => topics.length);
  const examined = new Set(history.flatMap(turn => turn.kind === 'exam' ? [turn.option_id] : []));
  return {
    history, expected, checklist, found: topicsWith('found'), missed, checklistDetails, cues: review ? cues : [],
    skippedExams: (review?.prepared_exams ?? []).filter(exam => !examined.has(exam.id)),
  };
}

/** Cue highlights: moments the patient or a companion dropped a cue, and whether the student followed it up. */
function reviewCues(submission: ReviewSubmission, review: Pick<Review, 'facts' | 'expected_facts' | 'asides'> | undefined) {
  return analyzeCues({ history: submission.session.history, facts: review?.facts, expected: review?.expected_facts,
    asides: review?.asides, endedAt: withdrawalOf(submission)?.sequence, delivered: submission.transcript_refs });
}
export const cueTag = (cue: PatientCue) => `${cue.speaker === 'Patient' ? 'Patient' : cue.speaker} cue · ${CUE_LABELS[cue.kind]}`;
export const cueVerdict = (cue: PatientCue) => cue.explored
  ? `Picked up${cue.followUp ? `: "${cue.followUp.text}"` : ''}`
  : cue.followUp ? 'Glossed over: the next question moved on' : 'Not followed up';

// The PDF's built-in fonts cover Latin-1 and Windows-1252 punctuation; anything else would print as junk.
const WINDOWS_1252 = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const printable = (text: string) => text.replace(/→/g, '->').replace(/[✓✔]/g, '').replace(/✎/g, '')
  .replace(/[^\n\r\t\x20-\x7e\xa0-\xff]/g, char => WINDOWS_1252.includes(char) ? char : '?');
const fileSafe = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'student';

/** Builds the review as a text PDF (selectable, searchable) and downloads it. */
export async function downloadReviewPdf(submission: ReviewSubmission, review: Review | undefined, feedback: Feedback) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const page = { width: pdf.internal.pageSize.getWidth(), height: pdf.internal.pageSize.getHeight() };
  const margin = 56;
  const width = page.width - margin * 2;
  const ink: [number, number, number] = [28, 28, 26];
  const muted: [number, number, number] = [92, 94, 88];
  const green: [number, number, number] = [29, 107, 58];
  const accent: [number, number, number] = [29, 97, 87];
  let y = margin;

  const room = (height: number) => {
    if (y + height <= page.height - margin - 18) return;
    pdf.addPage();
    y = margin;
  };
  const font = (size: number, style: 'normal' | 'bold' | 'italic' = 'normal', color = ink) => {
    pdf.setFont('helvetica', style);
    pdf.setFontSize(size);
    pdf.setTextColor(...color);
  };
  /** Wrapped text. A bold label runs in before it, with later lines hanging under the text. */
  const write = (text: string, { size = 10.5, style = 'normal' as 'normal' | 'bold' | 'italic', color = ink, indent = 0, label = '', after = 4 } = {}) => {
    const leading = size * 1.4;
    font(size, 'bold', color);
    const labelText = label ? printable(label) + ' ' : '';
    const labelWidth = labelText ? pdf.getTextWidth(labelText) : 0;
    font(size, style, color);
    const lines: string[] = pdf.splitTextToSize(printable(text), width - indent - labelWidth);
    lines.forEach((line, index) => {
      room(leading);
      if (index === 0 && labelText) {
        font(size, 'bold', color);
        pdf.text(labelText, margin + indent, y, { baseline: 'top' });
        font(size, style, color);
      }
      pdf.text(line, margin + indent + labelWidth, y, { baseline: 'top' });
      y += leading;
    });
    y += after;
  };
  const heading = (text: string) => {
    room(40);
    y += 10;
    write(text, { size: 13.5, style: 'bold', after: 6 });
  };

  const facts = summarise(submission, review);
  const { cues } = facts;
  const penalties = communicationPenalties(submission, feedback);
  const withdrawal = withdrawalOf(submission);
  const grade = overallGrade(feedback.grade.scores, penalties.points);

  // Title block.
  write('Consultation review', { size: 22, style: 'bold', after: 2 });
  write(submission.session.case.title, { size: 13, after: 8 });
  write(`${submission.student}`, { label: 'Student:', size: 10, after: 0 });
  write(submission.session.case.patient_name, { label: 'Patient:', size: 10, after: 0 });
  write(submittedLabel(submission.submitted_at), { label: 'Submitted:', size: 10, after: 0 });
  write(grade ? `${grade.label}, ${grade.points}/${grade.max} points` : 'Not graded yet', { label: 'Grade:', size: 10, after: 8 });
  pdf.setDrawColor(...ink);
  pdf.setLineWidth(0.8);
  pdf.line(margin, y, page.width - margin, y);
  y += 14;

  // Summary box: written first, then framed with a left rule.
  const boxTop = y;
  y += 8;
  write('Summary', { size: 12, style: 'bold', indent: 12, after: 4 });
  write(submission.diagnosis || 'none entered', { label: 'Student diagnosis:', indent: 12 });
  write(review?.diagnosis ?? submission.expected_diagnosis, { label: 'Case diagnosis:', indent: 12 });
  write(`${facts.found.map(topicLabel).join(', ') || 'none'}.`,
    { label: `Case checklist (${facts.found.length} of ${facts.expected.length} captured):`, indent: 12 });
  for (const { label, topics } of facts.checklistDetails) {
    write(`${topics.map(topicLabel).join(', ')}.`, { label: `${label}:`, indent: 12 });
  }
  if (cues.length) write(`${cues.filter(cue => cue.explored).length} of ${cues.length} picked up.`, { label: 'Cue highlights:', indent: 12 });
  if (facts.skippedExams.length) write(facts.skippedExams.map(exam => exam.label).join(', ') + '.', { label: 'Examinations not performed:', indent: 12 });
  if (penalties.incidents.length) write(`${penalties.points} point${penalties.points === 1 ? '' : 's'} deducted${penalties.incidents.some(item => item.dismissed) ? ' (some dismissed by the teacher)' : ''}.`,
    { label: 'Communication deductions:', indent: 12 });
  if (withdrawal) write(`"${withdrawal.closing_line}"`, { label: 'The patient ended the consultation:', indent: 12 });
  if (pdf.getNumberOfPages() === 1) {
    pdf.setDrawColor(...accent);
    pdf.setLineWidth(2.5);
    pdf.line(margin, boxTop, margin, y);
  }
  y += 6;

  // 1. Transcript, with the teacher's annotations under each line.
  heading('1. Transcript');
  let number = 0;
  const line = (sequence: number, speaker: 'student' | 'patient', text: string) => {
    number += 1;
    write(text, { label: `${speaker === 'student' ? 'Student' : 'Patient'} [${number}]:`, after: 2 });
    const marks = feedback.annotations.filter(mark => mark.sequence === sequence && mark.speaker === speaker && mark.end <= text.length)
      .sort((a, b) => a.start - b.start);
    for (const mark of marks) {
      const quote = `"${text.slice(mark.start, mark.end)}"`;
      const said = mark.note.trim() ? ` Could have said: "${mark.note.trim()}"` : '';
      const comment = mark.follow_up?.trim() ? ` Comment: ${mark.follow_up.trim()}` : '';
      const kind = mark.kind === 'highlight' ? 'Highlighted' : mark.kind === 'strike' ? 'Struck' : 'Comment on';
      write(`${quote}.${said}${comment}`, { label: `${kind}:`, size: 9, color: mark.kind === 'strike' ? green : muted, indent: 18, after: 2 });
    }
  };
  line(0, 'patient', submission.session.opening.text);
  const guest = submission.session.companion;
  if (guest) write(guest.intro, { label: guest.name + ' (' + guest.relation + ')', color: muted, after: 2 });
  for (const turn of facts.history) {
    if (turn.kind === 'exam') {
      write(`${turn.region}, ${turn.action?.replaceAll('_', ' ')}. ${turn.finding || turn.reply.text}`, { label: 'Exam:', color: muted, after: 2 });
      continue;
    }
    if (turn.student_text !== undefined) line(turn.sequence, 'student', turn.student_text ?? '');
    const incident = penalties.incidents.find(item => item.sequence === turn.sequence);
    if (incident) write(`The student ${incidentReason(incident.incident)}: "${incident.incident.quote}".${incident.dismissed ? ' Dismissed by the teacher.' : ' 1 point deducted.'}`,
      { label: 'Communication deduction:', size: 9, color: [179, 38, 30], indent: 18, after: 2 });
    line(turn.sequence, 'patient', turn.reply.text);
    const cueNote = (cue: PatientCue) => write(`"${cue.quote}" ${cueVerdict(cue)}.`, { label: `${cueTag(cue)}:`, size: 9, color: cue.explored ? green : [138, 90, 0], indent: 18, after: 2 });
    cues.filter(cue => cue.sequence === turn.sequence && cue.speaker === 'Patient').forEach(cueNote);
    if (turn.companion_line) write(turn.companion_line.text, { label: turn.companion_line.name, color: muted, after: 2 });
    cues.filter(cue => cue.sequence === turn.sequence && cue.speaker !== 'Patient').forEach(cueNote);
    if (withdrawal?.sequence === turn.sequence) write('The patient ended the consultation here.', { size: 9, style: 'bold', color: muted, indent: 18, after: 2 });
    const mark = feedback.turns[turn.sequence]?.mark;
    if (mark) write(mark === 'good' ? 'Good' : 'To improve', { label: 'Teacher mark:', size: 9, color: mark === 'good' ? green : [138, 90, 0], indent: 18, after: 2 });
    y += 3;
  }

  // 2. Written work.
  heading('2. Student’s written work');
  if (!submission.notes.trim() && !submission.plan.trim()) write('No notes or plan submitted.');
  else {
    write(submission.notes.trim() || 'None.', { label: 'Notes:' });
    write(submission.plan.trim() || 'None.', { label: 'Plan:' });
  }

  // 3. Grade: rubric table, then the overall grade from the points.
  heading('3. Grade');
  const rowHeight = 20;
  const scoreColumn = margin + width - 90;
  pdf.setDrawColor(212, 215, 209);
  pdf.setLineWidth(0.6);
  if (penalties.incidents.length) {
    // Shown as its own row so the deduction is visible next to the rubric total.
    room(rowHeight);
    font(10);
    pdf.text('Communication deductions', margin + 8, y + 6, { baseline: 'top' });
    pdf.text(`-${penalties.points}`, scoreColumn, y + 6, { baseline: 'top' });
    pdf.rect(margin, y, width, rowHeight);
    pdf.line(scoreColumn - 10, y, scoreColumn - 10, y + rowHeight);
    y += rowHeight;
  }
  for (const criterion of [...CRITERIA.map(item => ({ label: item.label, score: feedback.grade.scores[item.key] })), null]) {
    room(rowHeight);
    const scored = CRITERIA.flatMap(item => feedback.grade.scores[item.key] ?? []);
    font(10, criterion ? 'normal' : 'bold');
    pdf.text(criterion ? criterion.label : 'Total', margin + 8, y + 6, { baseline: 'top' });
    pdf.text(criterion ? (criterion.score ? `${criterion.score} / 5` : 'Not scored')
      : scored.length ? `${scored.reduce((sum, value) => sum + value, 0)} / ${scored.length * 5}` : 'Not scored', scoreColumn, y + 6, { baseline: 'top' });
    pdf.rect(margin, y, width, rowHeight);
    pdf.line(scoreColumn - 10, y, scoreColumn - 10, y + rowHeight);
    y += rowHeight;
  }
  y += 10;
  write(grade ? `${grade.label}, ${grade.points}/${grade.max} points` : 'Scored once all four criteria have a score.', { label: 'Overall grade:', size: 11.5 });
  write(bandRanges().map(band => `${band.label} ${band.min === 0 ? `below ${band.max + 1}` : `${band.min}-${band.max}`}`).join('   '),
    { label: 'Bands:', size: 9, color: muted });

  // 4. Teacher feedback.
  heading('4. Teacher feedback');
  const sections: [string, string][] = [['What went well', feedback.went_well], ['What to improve', feedback.to_improve], ['Further thoughts', feedback.notes]];
  const written = sections.filter(([, text]) => text.trim());
  if (!written.length) write('No written feedback yet.', { color: muted });
  for (const [title, text] of written) {
    write(title, { style: 'bold', after: 1 });
    write(text.trim(), { after: 8 });
  }

  // Footer on every page.
  const pages = pdf.getNumberOfPages();
  for (let index = 1; index <= pages; index++) {
    pdf.setPage(index);
    font(8, 'normal', muted);
    pdf.text(printable(`Consultation review · ${submission.student} · ${submission.session.case.title}`), margin, page.height - 34, { baseline: 'top' });
    pdf.text(`Page ${index} of ${pages}`, page.width - margin, page.height - 34, { baseline: 'top', align: 'right' });
  }
  pdf.save(`consultation-review-${fileSafe(submission.student)}-${submission.submitted_at.slice(0, 10)}.pdf`);
}
