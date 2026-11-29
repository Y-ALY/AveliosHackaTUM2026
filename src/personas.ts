import type { CompanionIdentity } from './encounter/api';

export const personas = [
  {
    id: 'wrist-fall', name: 'Nora Weber', companionName: 'Mia', age: 29, detail: 'Wrist pain after a fall',
    greeting: 'Hello.', complaint: 'My wrist hurts.',
    answer: 'It happened yesterday evening. It hurt right away and was still aching this morning.',
  },
  {
    id: 'ankle-twist', name: 'Lena Ortiz', companionName: 'Dani', age: 24, detail: 'Ankle pain after a twist',
    greeting: 'Hello.', complaint: 'My ankle hurts.',
    answer: 'Last night, just after rehearsal. I felt it as soon as my foot rolled.',
  },
  {
    id: 'shoulder-overhead', name: 'Sam Idris', companionName: 'Rosa', age: 42, detail: 'Shoulder pain with overhead use',
    greeting: 'Hello.', complaint: 'My shoulder hurts.',
    answer: 'About six weeks ago. It crept up over a few days.',
  },
] as const;

export interface Persona {
  id: string;
  name: string;
  age?: number;
  detail?: string;
  companion?: CompanionIdentity | null;
  asset?: { id: string; version: number };
}
