// The consultation review as data, and as a downloadable PDF. Shared by the teacher's review and the student's copy,
// so both download the same document.
import type { EncounterTurn, Session } from '../encounter/api';
import { overallGrade, bandRanges, type Criterion } from '../../shared/grading.js';
import type { TranscriptAnnotation } from './TranscriptLine';

export interface ReviewSubmission {
  student: string;
  submitted_at: string;
  session: Session;
  diagnosis: string;
  expected_diagnosis: string;
  notes: string;
  plan: string;
}
export interface TurnFeedback { mark: 'good' | 'improve' | null; note: string; quote?: string }
/** Only the rubric scores are stored. The overall grade follows from them (and, later, any penalty). */
export interface Grade { scores: Partial<Record<Criterion, number>> }
export interface Feedback {
  went_well: string; to_improve: string; notes: string; turns: Record<string, TurnFeedback>;
  board?: unknown; annotations: TranscriptAnnotation[]; grade: Grade;
}
/** The case key the teacher compares against, with the saved feedback. */
export interface Review {
  facts: Record<string, string>;
  expected_facts: string[];
  diagnosis: string;
  prepared_exams: { id: string; label: string; finding: string }[];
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

type Turn = EncounterTurn & { option_id?: string };

/** What the summary box reports: the case checklist and examinations not performed. */
export function summarise(submission: ReviewSubmission, review: Pick<Review, 'expected_facts' | 'prepared_exams'> | undefined) {
  const history = submission.session.history as Turn[];
  const dialogue = history.filter(turn => turn.kind === 'dialogue');
  const exams = history.filter(turn => turn.kind === 'exam');
  const revealed = new Set(dialogue.flatMap(turn => turn.facts_revealed ?? []));
  const expected = review?.expected_facts ?? [];
  const examined = new Set(exams.map(turn => turn.option_id));
  return {
    history, dialogue, exams, revealed, expected,
    found: expected.filter(fact => revealed.has(fact)),
    missed: expected.filter(fact => !revealed.has(fact)),
    skippedExams: (review?.prepared_exams ?? []).filter(exam => !examined.has(exam.id)),
  };
}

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
  const grade = overallGrade(feedback.grade.scores);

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
  write(`${facts.found.map(topicLabel).join(', ') || 'none'}.${facts.missed.length ? ` Missed: ${facts.missed.map(topicLabel).join(', ')}.` : ''}`,
    { label: `Case checklist (${facts.found.length} of ${facts.expected.length} captured):`, indent: 12 });
  if (facts.skippedExams.length) write(facts.skippedExams.map(exam => exam.label).join(', ') + '.', { label: 'Examinations not performed:', indent: 12 });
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
  for (const turn of facts.history) {
    if (turn.kind === 'exam') {
      write(`${turn.region}, ${turn.action?.replaceAll('_', ' ')}. ${turn.finding || turn.reply.text}`, { label: 'Exam:', color: muted, after: 2 });
      continue;
    }
    if (turn.student_text !== undefined) line(turn.sequence, 'student', turn.student_text ?? '');
    line(turn.sequence, 'patient', turn.reply.text);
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
