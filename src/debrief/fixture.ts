import type { DebriefLogEvent, DebriefView } from './analyze.js';

export interface DebriefFixture {
  personaId: string;
  provenance: string;
  /** Engine the sample imitates; "live" means voice delivery rules apply. */
  engine: string;
  /** Submitted working diagnosis (Plan > Working diagnosis & alternatives), verbatim. */
  diagnosis: string;
  notes: string;
  plan: string;
  completedPlanSections: number;
  log: DebriefLogEvent[];
  session: DebriefView;
}

/** Lazily load the sample wrist-fall session so it never ships in the interview bundle. */
export async function loadFixture(): Promise<DebriefFixture> {
  const [session, extra] = await Promise.all([
    import('./fixtures/wrist-fall-session.json'),
    import('./fixtures/wrist-fall-fixture.json'),
  ]);
  return { ...(extra.default as Omit<DebriefFixture, 'session'>), session: session.default as DebriefView };
}
