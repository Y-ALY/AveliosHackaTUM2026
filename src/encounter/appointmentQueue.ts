// A ticket's position is its number for the whole round. Accepted tickets leave an empty slot.
export type AppointmentRound = readonly (string | null)[];

const storageKey = (student: string) => `avelios.appointments.${student}`;

function saveRound(student: string, round: AppointmentRound) {
  try { localStorage.setItem(storageKey(student), JSON.stringify(round)); }
  catch { /* Storage unavailable: keep the round in memory for this visit. */ }
  return round;
}

export function newRound(student: string, caseIds: readonly string[]): AppointmentRound {
  const order = [...new Set(caseIds)];
  for (let end = order.length - 1; end > 0; end--) {
    const pick = Math.floor(Math.random() * (end + 1));
    [order[end], order[pick]] = [order[pick], order[end]];
  }
  return saveRound(student, order);
}

export function loadRound(student: string, caseIds: readonly string[]): AppointmentRound {
  try {
    const slots: unknown = JSON.parse(localStorage.getItem(storageKey(student)) ?? 'null');
    if (Array.isArray(slots) && slots.every(id => id === null || (typeof id === 'string' && id.length > 0))) {
      const remaining = slots.filter(id => id !== null);
      if (new Set(remaining).size === remaining.length) return slots;
    }
  } catch { /* Missing or unreadable rounds are seeded from the current catalog. */ }
  return newRound(student, caseIds);
}

export function waitingAppointments(round: AppointmentRound, caseIds?: readonly string[]) {
  return round.flatMap((id, index) => id !== null && (!caseIds || caseIds.includes(id)) ? [{ caseId: id, number: index + 1 }] : []);
}

export function acceptAppointment(student: string, round: AppointmentRound, caseId: string) {
  return saveRound(student, round.map(id => id === caseId ? null : id));
}
