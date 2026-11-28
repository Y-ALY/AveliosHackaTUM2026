import type { EncounterContext } from '../encounter/api';

interface CapturedTurn {
  id: string;
  requestId: string;
  context: EncounterContext;
  settling?: Promise<EncounterContext | undefined>;
  interrupted: boolean;
  previousSequence?: number;
  origin: "voice" | "typed";
  generation: number;
  ended?: number;
  text?: string;
  timer?: ReturnType<typeof setTimeout>;
}

export class TranscriptionTurns {
  private pending = new Map<string, CapturedTurn>();
  private done = new Set<string>();

  constructor(
    private capture: () => Omit<CapturedTurn, 'id' | 'requestId'>,
    private finish: (turn: CapturedTurn) => void,
    private partial: (id: string, delta: string) => void,
  ) {}

  start(id: string, held?: Omit<CapturedTurn, 'id' | 'requestId'>) {
    if (this.done.has(id) || this.pending.has(id)) return;
    const turn = { id, requestId: crypto.randomUUID(), ...(held ?? this.capture()) };
    this.pending.set(id, turn);
    turn.timer = setTimeout(() => this.complete(id, ''), 35000);
  }

  stop(id: string) {
    this.start(id);
    const turn = this.pending.get(id);
    if (!turn || turn.text !== undefined) return;
    clearTimeout(turn.timer);
    turn.ended ??= performance.now();
    turn.timer = setTimeout(() => this.complete(id, ''), 12000);
  }

  delta(id: string, text: string) {
    if (!this.pending.has(id)) return;
    this.partial(id, text);
  }

  complete(id: string, text: string) {
    if (this.done.has(id)) return;
    this.stop(id);
    const turn = this.pending.get(id)!;
    if (turn.text !== undefined) return;
    turn.text = text.trim();
    for (const [key, entry] of this.pending) {
      if (entry.text === undefined) break;
      clearTimeout(entry.timer);
      this.pending.delete(key);
      this.done.add(key);
      this.finish(entry);
    }
  }

  clear() {
    for (const turn of this.pending.values()) clearTimeout(turn.timer);
    this.pending.clear();
    this.done.clear();
  }

  get active() { return this.pending.size > 0; }
}
