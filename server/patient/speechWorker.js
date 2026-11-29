// Records patient lines with Kokoro for speechCache.prepareInWorker, outside the voice server's process.
import { recordLines } from './speechCache.js';
import { speakKokoro } from './localVoice.js';
import { affectDelivery } from '../../shared/patient-affect.js';

let queue = [];
let paused = false;
let started = false;

process.on('message', async message => {
  if ('pause' in message) paused = message.pause;
  if (message.prioritize) {
    queue.splice(0, queue.length, ...queue.filter(entry => entry.voice === message.prioritize),
      ...queue.filter(entry => entry.voice !== message.prioritize));
  }
  if (!message.entries || started) return;
  started = true;
  queue = [...message.entries];
  const finished = await recordLines({
    directory: message.directory, queue, paused: () => paused,
    // Each line is recorded with the prosody of the affect it will be played in.
    synthesize: (text, voice, affect, prosody = affectDelivery(affect)) => speakKokoro(text, voice, undefined, prosody),
    onRecorded: recorded => process.send({ recorded }),
  });
  process.send({ finished }, () => process.exit(0));
});
// Stop with the voice server.
process.on('disconnect', () => process.exit(0));
