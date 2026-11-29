export type NoteLine = { speaker: 'student' | 'patient' | 'companion'; text: string };
export type NotePoint = { text: string; sources: number[] };
export const notesRoute: string;
export const noteInstruction: string;
export function noteLines(lines: unknown): NoteLine[];
export function noteMessages(lines: readonly NoteLine[]): { role: string; content: string }[];
export function readNoteJSON(response: Response, limit?: number): Promise<unknown>;
export function notePoints(payload: unknown, lineCount: number): NotePoint[];
export function modelNotePoints(provider: string, payload: unknown, lineCount: number): NotePoint[];
