export const personas = [
  {
    id: 'wrist-fall', name: 'Nora Weber', age: 29, detail: 'Wrist pain after a fall',
    greeting: 'I fell yesterday and my right wrist still hurts.',
    answer: 'It happened yesterday evening. It hurt right away and was still aching this morning.',
  },
  {
    id: 'ankle-twist', name: 'Lena Ortiz', age: 24, detail: 'Ankle pain after a twist',
    greeting: 'I turned my left ankle last night. It’s still sore to walk on.',
    answer: 'It happened last night, just after rehearsal. I felt it as soon as my foot rolled.',
  },
  {
    id: 'shoulder-overhead', name: 'Sam Idris', age: 42, detail: 'Shoulder pain with overhead use',
    greeting: 'My right shoulder hurts when I reach up for anything.',
    answer: 'It started about six weeks ago. It crept up over a few days.',
  },
] as const;

export type Persona = typeof personas[number];
