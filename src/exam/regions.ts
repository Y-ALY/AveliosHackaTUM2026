import type { PatientModelHit } from '../components/PatientModel';
import type { EncounterTurn, ExamRegion, ExamVital } from '../encounter/api';
import type { PatientAsset } from '../patientAssets';

export type Side = 'left' | 'right' | 'midline';
export interface Contact { side: Side; label: string }

const NODE_REGIONS: Record<string, string> = {
  Sleeve: 'shoulder', UpperArm: 'upper arm', Forearm: 'forearm', Hand: 'hand',
  Shorts: 'upper leg', Thigh: 'thigh', Shin: 'lower leg', Foot: 'foot',
};

type Vec = readonly number[];
const sub = (a: Vec, b: Vec) => a.map((value, i) => value - b[i]);
const dot = (a: Vec, b: Vec) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const norm = (a: Vec) => Math.hypot(...a);
function distanceToBone(point: Vec, start: Vec, end: Vec) {
  const direction = sub(end, start);
  const chord = Math.min(1, Math.max(0, dot(sub(point, start), direction) / dot(direction, direction)));
  return norm(sub(sub(point, start), direction.map(value => value * chord)));
}

/**
 * Names a body contact as the exam service does (`backend/exam.py`, `label` and `SpatialAsset.region`),
 * so the popover can title the spot and offer only movements the service will accept.
 */
export function contactRegion(asset: Pick<PatientAsset, 'protocol' | 'joints'>, { node, point }: PatientModelHit): Contact {
  if (asset.protocol !== 2 || !asset.joints) {
    if (node === 'Neck') return { side: 'midline', label: 'neck' };
    if (node === 'Torso') return { side: 'midline', label: 'torso' };
    if (!node.startsWith('Right') && !node.startsWith('Left')) return { side: 'midline', label: 'head' };
    const side: Side = node.startsWith('Right') ? 'right' : 'left';
    const part = node.slice(side.length);
    if ((part === 'Hand' || part === 'Forearm') && point[1] >= .875 && point[1] <= .965) return { side, label: 'wrist' };
    if ((part === 'Shin' || part === 'Foot') && point[1] >= .068 && point[1] <= .153) return { side, label: 'ankle' };
    return { side, label: NODE_REGIONS[part] ?? 'head' };
  }
  const side: Side = point[0] > 0 ? 'left' : 'right';
  const { shoulder, elbow, wrist, knee, ankle } = asset.joints[side];
  const [x, height] = point;
  const width = Math.abs(shoulder[0]);
  if (height > shoulder[1] + .12 && Math.abs(x) < width * .9) return { side: 'midline', label: height > shoulder[1] + .16 ? 'head' : 'neck' };
  if (['Skin', 'Top', 'Dress'].includes(node) && Math.abs(x) > width * .82) {
    if (distanceToBone(point, shoulder, elbow) < .116 && height >= shoulder[1] - .102) return { side, label: 'shoulder' };
    if (node !== 'Dress' && Math.abs(x) > width * 1.06) {
      if (node === 'Skin' && norm(sub(point, wrist)) <= .078) return { side, label: 'wrist' };
      if (node === 'Skin' && height < wrist[1] - .035 && Math.abs(x) > width * 1.36) return { side, label: 'hand' };
      if (distanceToBone(point, shoulder, elbow) < .087) return { side, label: 'upper arm' };
      if (node === 'Skin' && distanceToBone(point, elbow, wrist) < .08) return { side, label: 'forearm' };
    }
  }
  if (height < knee[1] + .20 || node === 'Bottom') {
    if (height >= knee[1] - .055) return { side, label: 'upper leg' };
    if (height >= ankle[1] - .033 && height <= ankle[1] + .074 && Math.abs(point[2] - ankle[2]) < .086) return { side, label: 'ankle' };
    return { side, label: height < ankle[1] ? 'foot' : 'lower leg' };
  }
  return { side: 'midline', label: 'torso' };
}

/** The menu area for a contact, used to show that area's exam options beside the point actions. */
export function regionForContact(asset: Pick<PatientAsset, 'protocol' | 'joints'>, hit: PatientModelHit, contact = contactRegion(asset, hit)): ExamRegion {
  if (contact.label === 'head' || contact.label === 'neck') return 'head';
  if (contact.label === 'torso') {
    const shoulder = asset.protocol === 2 && asset.joints ? asset.joints.right.shoulder[1] : 1.33;
    return hit.point[1] >= shoulder - .13 ? 'chest' : 'abdomen';
  }
  return /shoulder|arm|wrist|hand/.test(contact.label) ? 'arms' : 'legs';
}

/** The movement the exam service accepts at this contact, if any. */
export const MOVEMENTS: Record<string, { maneuver: string; label: string }> = {
  wrist: { maneuver: 'wrist_extension', label: 'Extend the wrist here' },
  ankle: { maneuver: 'ankle_inversion', label: 'Invert the ankle here' },
  shoulder: { maneuver: 'overhead_raise', label: 'Raise the arm overhead here' },
};

export function contactTitle({ side, label }: Contact) {
  const text = side === 'midline' ? label : `${side} ${label}`;
  return text[0].toUpperCase() + text.slice(1);
}

export function recordedVitals(history: EncounterTurn[]) {
  const values: Partial<Record<ExamVital, string>> = {};
  for (const turn of history) {
    if (turn.kind === 'exam' && turn.vital && turn.finding) values[turn.vital] = turn.finding;
  }
  return values;
}
