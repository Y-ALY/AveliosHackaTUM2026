import { chunks, toPcm16 } from '../pcm.js';
import { withTimeout, type AvatarProvider, type AvatarSpeech } from '../types';

/** How long the face may take to start a line before the app plays the audio itself. */
const START_TIMEOUT_MS = 4000;
/** After this much of a line has played, Simli's "silent" means the line has finished. */
const FINISHED_SHARE = .7;

/**
 * Simli lip-syncs audio we send: the patient's own voice from the voice server, so the avatar never chooses words
 * and the student's microphone never reaches it. The SDK is loaded only when a video session starts.
 */
export function createSimliProvider(): AvatarProvider {
  type Client = InstanceType<typeof import('simli-client').SimliClient>;
  let client: Client | undefined;
  let closing = false;
  let speaking = false;
  const endListeners = new Set<(cause: 'ended' | 'dropped') => void>();
  const speakListeners = new Set<(on: boolean) => void>();
  let current: { cancel(): void } | undefined;

  const ended = (cause: 'ended' | 'dropped') => {
    if (closing) return;
    current?.cancel();
    endListeners.forEach(listener => listener(cause));
  };

  return {
    name: 'simli',
    async connect(video, audio, grant) {
      if (!grant.session_token) throw new Error('The video session has no token.');
      // simli-client is CommonJS: Vite's dev server exposes it only as the default export, a build as named ones.
      const module = await import('simli-client') as unknown as typeof import('simli-client') & { default?: typeof import('simli-client') };
      const { SimliClient, LogLevel } = module.SimliClient ? module : module.default!;
      closing = false;
      // LiveKit transport: Simli's default, relayed by its media servers, which copes better with venue networks.
      client = new SimliClient(grant.session_token, video, audio, null, LogLevel.ERROR, 'livekit');
      client.on('speaking', () => { speaking = true; speakListeners.forEach(listener => listener(true)); });
      client.on('silent', () => { speaking = false; speakListeners.forEach(listener => listener(false)); });
      client.on('stop', () => ended('ended'));
      client.on('error', () => ended('dropped'));
      await withTimeout(client.start(), 15000, 'The video patient took too long to connect.');
    },
    async disconnect() {
      closing = true;
      current?.cancel();
      const closed = client;
      client = undefined;
      await closed?.stop().catch(() => {});
    },
    async speak(_text, { audio }) {
      const active = client;
      if (!active) throw new Error('The video patient is not connected.');
      const { bytes, duration } = await toPcm16(audio);
      if (client !== active) throw new Error('The video patient disconnected.');
      current?.cancel();

      let startedAt = 0;
      let settle!: (played: boolean) => void;
      let begin!: () => void;
      let fail!: (error: Error) => void;
      const done = new Promise<boolean>(resolve => { settle = resolve; });
      const started = new Promise<void>((resolve, reject) => { begin = resolve; fail = reject; });
      started.catch(() => {});
      const timers: ReturnType<typeof setTimeout>[] = [];
      const finish = (played: boolean) => {
        timers.forEach(clearTimeout);
        speakListeners.delete(onSpeaking);
        if (current === line) current = undefined;
        settle(played);
      };
      const onSpeaking = (on: boolean) => {
        if (on && !startedAt) {
          startedAt = performance.now();
          begin();
          // If "silent" never arrives, the line is over once its audio has had time to play.
          timers.push(setTimeout(() => finish(true), duration * 1000 + 1500));
        } else if (!on && startedAt && performance.now() - startedAt >= duration * 1000 * FINISHED_SHARE) {
          finish(true);
        }
      };
      const line = {
        cancel: () => {
          if (startedAt) client?.ClearBuffer();
          fail(new Error('Cancelled before the avatar spoke.'));
          finish(false);
        },
      };
      current = line;
      speakListeners.add(onSpeaking);
      timers.push(setTimeout(() => {
        if (startedAt) return;
        // The face never started: drop the queued audio so it can't play late, and let the app play it instead.
        client?.ClearBuffer();
        fail(new Error('The video patient did not start speaking.'));
        finish(false);
      }, START_TIMEOUT_MS + duration * 250));
      for (const chunk of chunks(bytes)) active.sendAudioData(chunk);
      if (speaking) onSpeaking(true);
      return { duration, started, done, cancel: line.cancel } satisfies AvatarSpeech;
    },
    interrupt() {
      current?.cancel();
      client?.ClearBuffer();
    },
    onEnd(listener) {
      endListeners.add(listener);
      return () => endListeners.delete(listener);
    },
  };
}
