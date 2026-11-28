export const INITIAL_TRUST: 50;
export const MAX_TRUST_DELTA: 10;
export interface TrustRating {
  delta: number;
  reason: string;
  source: "model" | "mock";
}
export function mockTrustScore(text: string, interrupted?: boolean): TrustRating;
export function trustInstructions(base: string, score: number): string;
export function trustChange(before: number, result: TrustRating): {
  trustBefore: number; trustAfter: number; trustReason: string; trustSource: TrustRating["source"];
};
export function validTrustRating(value: unknown): value is Pick<TrustRating, "delta" | "reason">;
export class TrustSession {
  readonly score: number;
  constructor(
    evaluate: (text: string, interrupted: boolean) => Promise<TrustRating>,
    record: (event: { turn: number; t: number; speaker: "student"; text: string } & ReturnType<typeof trustChange>) => void,
  );
  start(id: string, turn: number, interrupted: boolean): void;
  complete(id: string, text: string): Promise<void>;
  close(): void;
}
