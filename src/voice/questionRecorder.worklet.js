class QuestionRecorder extends AudioWorkletProcessor {
  samples;
  length = 0;

  constructor() {
    super();
    this.port.onmessage = event => {
      if (event.data === 'start') {
        this.samples = new Int16Array(sampleRate * 30);
        this.length = 0;
      } else if (event.data === 'stop' && this.samples) {
        this.port.postMessage({ samples: this.samples, length: this.length }, [this.samples.buffer]);
        this.samples = undefined;
      }
    };
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (this.samples && channel) {
      const count = Math.min(channel.length, this.samples.length - this.length);
      for (let i = 0; i < count; i++) {
        const value = Math.max(-1, Math.min(1, channel[i]));
        this.samples[this.length++] = value * (value < 0 ? 32768 : 32767);
      }
    }
    return true;
  }
}

registerProcessor('question-recorder', QuestionRecorder);
