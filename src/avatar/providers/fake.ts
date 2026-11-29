import type { AvatarProvider, AvatarSpeech } from '../types';

/**
 * A test signal in place of the video patient: a labelled card whose level bars follow the patient's voice.
 * It checks the connection, timing, barge-in and cost guards with no service and no cost
 * (AVATAR_PROVIDER=fake). It is deliberately not a face, so it is never mistaken for the patient.
 */
export function createFakeProvider(): AvatarProvider {
  let frame = 0;
  let speaking = false;
  let closed = true;
  let output: HTMLAudioElement | undefined;
  let current: { cancel(): void } | undefined;
  const endListeners = new Set<(cause: 'ended' | 'dropped') => void>();
  const levels = new Array(24).fill(0);

  let keyed = false;
  const draw = (canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d')!;
    const { width, height } = canvas;
    const paint = (time: number) => {
      if (closed) return;
      // A keyed session is filmed against the green screen, like the real avatar.
      const background = context.createLinearGradient(0, 0, 0, height);
      background.addColorStop(0, '#2c3a36');
      background.addColorStop(1, '#1d2725');
      context.fillStyle = keyed ? 'rgb(0, 177, 64)' : background;
      context.fillRect(0, 0, width, height);
      if (keyed) {
        context.fillStyle = '#2c3a36';
        context.fillRect(width * .12, height * .3, width * .76, height * .58);
      }
      context.textAlign = 'center';
      context.fillStyle = '#e9efe9';
      context.font = '600 30px "DM Sans", Arial, sans-serif';
      context.fillText('Video test signal', width / 2, 190);
      context.fillStyle = '#a9b8b1';
      context.font = '20px "DM Sans", Arial, sans-serif';
      context.fillText('No avatar service. Set AVATAR_PROVIDER=simli', width / 2, 226);
      context.fillText('for the video patient.', width / 2, 254);
      // Level bars: they move only while the patient's voice is playing.
      const barWidth = 10;
      const gap = 6;
      const left = width / 2 - (levels.length * (barWidth + gap) - gap) / 2;
      for (let index = 0; index < levels.length; index++) {
        const target = speaking ? .25 + .75 * Math.abs(Math.sin(time / 140 + index * .9) * Math.sin(time / 310 + index * .37)) : .06;
        levels[index] += (target - levels[index]) * .25;
        const bar = 8 + levels[index] * 90;
        context.fillStyle = speaking ? '#8fd0a5' : '#5d6e68';
        context.fillRect(left + index * (barWidth + gap), 360 - bar / 2, barWidth, bar);
      }
      context.fillStyle = speaking ? '#8fd0a5' : '#7f8f89';
      context.font = '600 18px "DM Sans", Arial, sans-serif';
      context.fillText(speaking ? 'Patient speaking' : 'Waiting for the patient', width / 2, 450);
      frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
  };

  const provider: AvatarProvider = {
    name: 'fake',
    async connect(video, audio, grant) {
      closed = false;
      keyed = Boolean(grant.keyed);
      output = audio;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 512;
      draw(canvas);
      video.srcObject = canvas.captureStream(30);
      await new Promise(resolve => setTimeout(resolve, 300));
    },
    async disconnect() {
      closed = true;
      cancelAnimationFrame(frame);
      current?.cancel();
    },
    async speak(_text, { audio }) {
      if (closed || !output) throw new Error('The video patient is not connected.');
      current?.cancel();
      const element = output;
      const url = URL.createObjectURL(new Blob([audio]));
      let settle!: (played: boolean) => void;
      let begin!: () => void;
      let fail!: (error: Error) => void;
      const done = new Promise<boolean>(resolve => { settle = resolve; });
      const started = new Promise<void>((resolve, reject) => { begin = resolve; fail = reject; });
      started.catch(() => {});
      const finish = (played: boolean) => {
        speaking = false;
        element.onplaying = element.onended = element.onerror = null;
        URL.revokeObjectURL(url);
        if (current === line) current = undefined;
        settle(played);
      };
      const line = { cancel: () => { element.pause(); fail(new Error('Cancelled')); finish(false); } };
      current = line;
      element.onplaying = () => { speaking = true; begin(); };
      element.onended = () => finish(true);
      element.onerror = () => { fail(new Error('Audio failed')); finish(false); };
      element.srcObject = null;
      element.src = url;
      await new Promise<void>(resolve => { element.onloadedmetadata = () => resolve(); setTimeout(resolve, 1500); });
      element.play().catch(() => { fail(new Error('Autoplay blocked')); finish(false); });
      return { duration: Number.isFinite(element.duration) ? element.duration : 0, started, done, cancel: line.cancel } satisfies AvatarSpeech;
    },
    interrupt() { current?.cancel(); },
    onEnd(listener) {
      endListeners.add(listener);
      return () => endListeners.delete(listener);
    },
  };
  // Tests drive the provider's own endings, which a real session reaches only after minutes or on a network drop.
  (window as unknown as { __fakeAvatar?: object }).__fakeAvatar = {
    end: (cause: 'ended' | 'dropped') => { if (!closed) { closed = cause === 'ended'; endListeners.forEach(listener => listener(cause)); } },
  };
  return provider;
}
