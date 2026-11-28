import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSpeechFrames, readSpeechFrames, speechPoseAt } from '../shared/speechFrames.js';
import { monoPcmWav } from '../server/patient/wav.js';

test('mouth poses include consonant closure, distinct vowels, and silent rest', () => {
  const samples = new Float32Array(4800);
  samples.fill(.16, 480, 4320);
  const track = buildSpeechFrames(samples, 24000, 'ˈmuːiæ');
  const wav = monoPcmWav(Buffer.alloc(samples.length * 2), 24000, track);
  const decoded = readSpeechFrames(Uint8Array.from(wav).buffer);
  assert.deepEqual(decoded, track);
  const poses = Array.from({ length: 10 }, (_, i) => speechPoseAt(decoded, i * .02));
  assert.deepEqual(poses[0], [0, 0, 0, 0]);
  assert.deepEqual(poses[9], [0, 0, 0, 0]);
  assert.ok(poses.some(pose => pose[3] > .8 && pose[0] === 0));
  assert.ok(poses.some(pose => pose[1] > .8 && pose[2] === 0));
  assert.ok(poses.some(pose => pose[2] > .7 && pose[1] === 0));
  assert.ok(poses.some(pose => pose[0] > .7));
});
