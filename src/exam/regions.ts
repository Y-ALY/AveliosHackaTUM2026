import type { PatientModelHit } from '../components/PatientModel';
import type { EncounterTurn, ExamRegion, ExamVital } from '../encounter/api';

export function regionForHit({ node, point }: PatientModelHit): ExamRegion | null {
  // All three v1 assets share a torso mesh in metres, measured from the feet.
  if (node === 'Torso') return point[1] >= 1.20 ? 'chest' : 'abdomen';
  if (/^(Head|Neck|Hair|Mouth|Eyes|Pupils|Brows)$/.test(node)) return 'head';
  if (/^(Left|Right)(Shoulder|Sleeve|UpperArm|Forearm|Hand)$/.test(node)) return 'arms';
  if (/^(Left|Right)(Shorts|Thigh|Shin|Foot)$/.test(node)) return 'legs';
  return null;
}

export function recordedVitals(history: EncounterTurn[]) {
  const values: Partial<Record<ExamVital, string>> = {};
  for (const turn of history) {
    if (turn.kind === 'exam' && turn.vital && turn.finding) values[turn.vital] = turn.finding;
  }
  return values;
}
