import assert from 'node:assert/strict';
import test from 'node:test';
import { recordedVitals, regionForHit } from '../src/exam/regions.ts';
import { soundExample } from '../src/exam/sounds.ts';

test('model clicks distinguish chest and abdomen on the shared torso and both sets of limbs', () => {
  for (const [node, y, region] of [
    ['Torso', 1.32, 'chest'], ['Torso', 1.06, 'abdomen'], ['Eyes', 1.63, 'head'],
    ['RightSleeve', 1.35, 'arms'], ['LeftHand', 0.82, 'arms'],
    ['RightFoot', 0.09, 'legs'], ['LeftShorts', 0.80, 'legs'], ['Unknown', 0, null],
  ]) assert.equal(regionForHit({ node, point: [0, y, 0] }), region);
});

test('vitals start empty and use only the latest recorded objective measurement', () => {
  const history = [{ kind: 'dialogue', vital: 'pulse', finding: 'dialogue' },
    { kind: 'exam', vital: 'oxygen', reply: { text: 'A patient line.' } }];
  assert.deepEqual(recordedVitals(history), {});
  history.push({ kind: 'exam', vital: 'pulse', finding: '72 bpm' },
    { kind: 'exam', vital: 'pulse', finding: '75 bpm' });
  assert.deepEqual(recordedVitals(history), { pulse: '75 bpm' });
});

test('both sound illustrations are brief, audible waveforms within digital headroom', () => {
  for (const sound of ['heart', 'lungs']) {
    const samples = soundExample(sound, 8000);
    assert.ok(samples.length >= 8000 && samples.length <= 24000);
    assert.ok(samples.some(value => Math.abs(value) > 0.01));
    assert.ok(samples.every(value => Math.abs(value) < 1));
  }
});
