import type { TurnLatency } from "./types";

export type AudioDelivery = "played" | "cut_off" | "unconfirmed";
export interface Approval { text: string; ids: string[] }
export interface StudentTurn {
  turn: number; trust: number; exchangeId?: string; inputOrigin?: "voice" | "typed";
  interrupted?: boolean;
  unconfirmedTopics?: string[];
  stoppedAt?: number; latencyMs?: number; caseSequence?: number; approvals: Approval[];
}
export class PatientPlayback {
  constructor(deliver: (turn: StudentTurn, text: string, delivery: AudioDelivery) => void, latency: (value: TurnLatency) => void);
  begin(id: string, turn: StudentTurn): void;
  turn(id: string): StudentTurn | undefined;
  transcript(id: string, itemId: string, text: string): void;
  started(id: string, now: number): void;
  ended(id: string, delivery: AudioDelivery): void;
  truncated(itemId: string): void;
  done(id: string, status: string, hasAudio: boolean): void;
  close(): void;
}
export function heardFacts(text: string, approvals: Approval[], delivery: AudioDelivery): string[];
