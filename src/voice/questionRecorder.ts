import workletUrl from './questionRecorder.worklet.js?url&no-inline';

function wav(samples: Int16Array, length: number, sampleRate: number) {
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  view.setUint32(0, 0x52494646); // RIFF
  view.setUint32(4, 36 + length * 2, true);
  view.setUint32(8, 0x57415645); // WAVE
  view.setUint32(12, 0x666d7420); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461); // data
  view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) view.setInt16(44 + i * 2, samples[i], true);
  return buffer;
}

export async function createQuestionRecorder(stream: MediaStream, output: ((audio: ArrayBuffer) => void) | { chunk(pcm: Uint8Array): void; end(): void }, sampleRate = 16000) {
  const context = new AudioContext({ sampleRate });
  try {
    await context.audioWorklet.addModule(workletUrl);
    const source = context.createMediaStreamSource(stream);
    const recorder = new AudioWorkletNode(context, 'question-recorder');
    recorder.port.onmessage = ({ data }) => {
      if (typeof output === 'function') output(wav(data.samples, data.length, context.sampleRate));
      else if (data.end) output.end();
      else output.chunk(new Uint8Array(data.chunk.buffer));
    };
    // The worklet outputs silence. Connecting it keeps the capture graph running.
    source.connect(recorder).connect(context.destination);
    return {
      start: () => {
        recorder.port.postMessage(typeof output === 'function' ? 'start' : 'stream');
        return context.resume();
      },
      stop: () => recorder.port.postMessage('stop'),
      dispose: () => {
        recorder.port.close();
        source.disconnect();
        recorder.disconnect();
        void context.close();
      },
    };
  } catch (error) {
    void context.close();
    throw error;
  }
}
