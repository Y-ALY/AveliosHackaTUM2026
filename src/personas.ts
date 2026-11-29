export const personas = [
  {
    id: 'wrist-fall', name: 'Nora Weber', companionName: 'Mia', age: 29,
    greeting: 'Hello.', complaint: 'My wrist hurts.',
    answer: 'It happened yesterday evening. It hurt right away and was still aching this morning.',
  },
  {
    id: 'ankle-twist', name: 'Lena Ortiz', companionName: 'Dani', age: 24,
    greeting: 'Hello.', complaint: 'My ankle hurts.',
    answer: 'Last night, just after rehearsal. I felt it as soon as my foot rolled.',
  },
  {
    id: 'shoulder-overhead', name: 'Sam Idris', companionName: 'Rosa', age: 42,
    greeting: 'Hello.', complaint: 'My shoulder hurts.',
    answer: 'About six weeks ago. It crept up over a few days.',
  },
] as const;

export interface Persona {
  id: string;
  name: string;
  asset?: { id: string; version: number };
}
