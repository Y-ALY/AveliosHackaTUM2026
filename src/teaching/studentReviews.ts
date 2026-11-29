// Consultations submitted from this browser, so the student can find their teacher's review later.
// The session id doubles as the review link: only reviews the teacher has sent can be opened with it.
export interface SubmittedConsultation { id: string; student: string; submitted_at: string; code?: string }

const KEY = 'avelios.submittedConsultations';

export function submittedConsultations(): SubmittedConsultation[] {
  try {
    const items = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(items) ? items.filter(item => typeof item?.id === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberSubmission(item: SubmittedConsultation) {
  const others = submittedConsultations().filter(entry => entry.id !== item.id);
  try {
    localStorage.setItem(KEY, JSON.stringify([item, ...others].slice(0, 50)));
  } catch { /* Private browsing or full storage: the teacher can still share the review link. */ }
}

export const reviewHref = (id: string) => `/student/reviews/${encodeURIComponent(id)}?engine=local`;
