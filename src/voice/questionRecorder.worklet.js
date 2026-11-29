class QuestionRecorder extends AudioWorkletProcessor {
  samples;
  length = 0;
  sent = 0;
  stream = false;

  constructor() {
    super();
    this.port.onmessage = event => {
      if (event.data === 'start' || event.data === 'stream') {
        this.stream = event.data === 'stream';
        this.sent = 0;
        this.samples = new Int16Array(sampleRate * 30);
        this.length = 0;
      } else if (event.data === 'stop' && this.samples) {
        if (this.stream) {
          this.flush();
          this.port.postMessage({ end: true });
        } else {
          this.port.postMessage({ samples: this.samples, length: this.length }, [this.samples.buffer]);
        }
        this.samples = undefined;
      }
    };
  }

  flush() {
    if (this.sent === this.length) return;
    const chunk = this.samples.slice(this.sent, this.length);
    this.port.postMessage({ chunk }, [chunk.buffer]);
    this.sent = this.length;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (this.samples && channel) {
      const count = Math.min(channel.length, this.samples.length - this.length);
      for (let i = 0; i < count; i++) {
        const value = Math.max(-1, Math.min(1, channel[i]));
        this.samples[this.length++] = value * (value < 0 ? 32768 : 32767);
      }
      if (this.stream && this.length - this.sent >= 2048) this.flush();
    }
    return true;
  }
}

registerProcessor('question-recorder', QuestionRecorder);
