// Realtime can finish generating a transcript before the WebRTC audio buffer drains.
export class PatientPlayback {
  #responses = new Map();
  #deliver;
  #latency;

  constructor(deliver, latency) {
    this.#deliver = deliver;
    this.#latency = latency;
  }

  begin(id, turn) {
    if (!this.#responses.has(id)) this.#responses.set(id, { turn, text: "", started: false, done: false, audio: false });
  }

  turn(id) { return this.#responses.get(id)?.turn; }

  transcript(id, itemId, text) {
    const output = this.#responses.get(id);
    if (output) Object.assign(output, { itemId, text, audio: true });
  }

  started(id, now) {
    const output = this.#responses.get(id);
    if (!output) return;
    output.audio = output.started = true;
    const turn = output.turn;
    if (turn.stoppedAt !== undefined && turn.latencyMs === undefined && turn.inputOrigin) {
      turn.latencyMs = Math.max(0, Math.round(now - turn.stoppedAt));
      this.#latency({ turn: turn.turn, ms: turn.latencyMs, inputOrigin: turn.inputOrigin });
    }
  }

  ended(id, delivery) {
    const output = this.#responses.get(id);
    if (!output) return;
    output.audio = true;
    if (output.delivery !== "cut_off") output.delivery = delivery === "played" && !output.started ? "unconfirmed" : delivery;
    this.#flush(id, output);
  }

  truncated(itemId) {
    for (const [id, output] of this.#responses) {
      if (output.itemId === itemId) this.ended(id, "cut_off");
    }
  }

  done(id, status, hasAudio) {
    const output = this.#responses.get(id);
    if (!output) return;
    output.done = true;
    output.audio ||= hasAudio;
    if (!output.audio) { this.#responses.delete(id); return; }
    if (status !== "completed") output.delivery = output.started ? "cut_off" : "unconfirmed";
    this.#flush(id, output);
  }

  close() {
    for (const [id, output] of this.#responses) {
      if (output.audio) {
        output.done = true;
        output.delivery ??= output.started ? "cut_off" : "unconfirmed";
        this.#flush(id, output);
      }
    }
    this.#responses.clear();
  }

  #flush(id, output) {
    if (!output.done || !output.delivery) return;
    this.#responses.delete(id);
    this.#deliver(output.turn, output.text, output.delivery);
  }
}

export function heardFacts(text, approvals, delivery) {
  // Partial playback has no word-level alignment. Only credit an approved line present in fully delivered audio.
  if (delivery !== "played") return [];
  const normalize = value => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const spoken = " " + normalize(text) + " ";
  return [...new Set(approvals.filter(a => a.text && spoken.includes(" " + normalize(a.text) + " ")).flatMap(a => a.ids))];
}
