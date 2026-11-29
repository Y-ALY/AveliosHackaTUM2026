/**
 * Press-and-hold palpation: how hard the student presses, from real pressure hardware when there is any and from
 * how long they hold otherwise.
 *
 * Clinicians palpate light first, then with examination pressure, watching the patient's face, and ease off as
 * soon as the patient shows pain. "Firm" here is examination pressure: the point where a tender spot gives its
 * authored reaction. "Deep" is more than an exam of a sore spot needs.
 */
export type PressLevel = 'light' | 'firm' | 'deep';

/** Pressure from 0 to 1 at which each level starts. */
export const FIRM = .42;
export const DEEP = .85;
/** A press starts once the pointer has been held still this long. A shorter click still selects the spot. */
export const HOLD_MS = 170;
/** Without pressure hardware, holding still presses harder over this long. */
export const RAMP_MS = 2400;

export const levelFor = (pressure: number): PressLevel => pressure >= DEEP ? 'deep' : pressure >= FIRM ? 'firm' : 'light';

/** Holding still presses harder: firm after about 0.9 s and deep after about 2 s. */
export const rampPressure = (heldMs: number) => Math.min(1, Math.max(0, heldMs / RAMP_MS) ** .85);

/**
 * Safari reports Force Touch trackpad pressure as `webkitForce`: 1 is an ordinary click and 2 a force click, up to 3.
 * An ordinary click is a light touch, a force click is examination pressure and the hardest press is deep.
 */
export const forcePressure = (webkitForce: number) => Math.min(1, Math.max(0, (webkitForce - 1) / 1.45));

/**
 * Whether a pointer reports real pressure. A mouse always reports 0.5 while pressed, and many touch screens report a
 * constant too, so a touch counts only once it has reported more than one distinct value.
 */
export function pressureSource() {
  const seen = new Set<number>();
  return {
    observe(event: Pick<PointerEvent, 'pointerType' | 'pressure'>) {
      if (event.pointerType === 'mouse' || !Number.isFinite(event.pressure) || event.pressure <= 0) return;
      seen.add(Math.round(event.pressure * 100));
    },
    hardware(pointerType: string) {
      return pointerType === 'pen' ? seen.size > 0 : pointerType === 'touch' && seen.size > 1;
    },
  };
}

/** How far the skin gives under a fingertip at a given pressure, in metres: a few millimetres at most. */
export const indentDepth = (pressure: number) => .0065 * Math.min(1, pressure) ** 1.2;

export const LEVEL_LABEL: Record<PressLevel, string> = { light: 'Light', firm: 'Firm', deep: 'Deep' };

/** Regions a hand can close around, so the student's hand grips the limb while the thumb presses. */
export const GRIP_REGIONS: Record<string, readonly ['shoulder' | 'elbow' | 'wrist' | 'knee' | 'ankle', 'shoulder' | 'elbow' | 'wrist' | 'knee' | 'ankle' | 'up']> = {
  wrist: ['elbow', 'wrist'], forearm: ['elbow', 'wrist'], hand: ['elbow', 'wrist'],
  'upper arm': ['shoulder', 'elbow'],
  ankle: ['knee', 'ankle'], 'lower leg': ['knee', 'ankle'],
  'upper leg': ['knee', 'up'], thigh: ['knee', 'up'],
};

/**
 * After a tender spot's pain reaction, the student should ease off. Pressing deep this long after the reaction, or
 * staying at examination pressure for OVERPRESS_MS, counts as pressing on: the patient pulls away.
 */
export const DEEP_AFTER_PAIN_MS = 400;
export const OVERPRESS_MS = 1600;
