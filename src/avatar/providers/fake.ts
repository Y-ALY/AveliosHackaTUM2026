import type { AvatarProvider, AvatarSpeech } from '../types';

/**
 * A drawn stand-in for the video patient: a canvas stream in the video element and the patient's audio played
 * as given. No service, no cost. For tests and offline rehearsal of the video flow (AVATAR_PROVIDER=fake).
 */
export function createFakeProvider(): AvatarProvider {
  let frame = 0;
  let speaking = false;
  let closed = true;
  let output: HTMLAudioElement | undefined;
  let current: { cancel(): void } | undefined;
  const endListeners = new Set<(cause: 'ended' | 'dropped') => void>();

  const draw = (canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d')!;
    const paint = (time: number) => {
      if (closed) return;
      context.fillStyle = '#d9cbb8';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#e8c4a8';
      context.beginPath();
      context.ellipse(256, 220, 120, 150, 0, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#3b2a22';
      for (const x of [210, 302]) { context.beginPath(); context.arc(x, 200, 10, 0, Math.PI * 2); context.fill(); }
      const open = speaking ? 6 + 10 * Math.abs(Math.sin(time / 90)) : 2;
      context.beginPath();
      context.ellipse(256, 290, 34, open, 0, 0, Math.PI * 2);
      context.fill();
      frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
  };

  const provider: AvatarProvider = {
    name: 'fake',
    async connect(video, audio) {
      closed = false;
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
