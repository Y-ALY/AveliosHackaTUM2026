import assert from 'node:assert/strict';
import test from 'node:test';
import { contactRegion, contactTitle, recordedVitals, regionForContact } from '../src/exam/regions.ts';
import manifest from '../assets/manifest.json' with { type: 'json' };
import { soundExample } from '../src/exam/sounds.ts';

test('model clicks distinguish chest and abdomen on the shared torso and both sets of limbs', () => {
  const v1 = { protocol: 1 };
  for (const [node, y, region] of [
    ['Torso', 1.32, 'chest'], ['Torso', 1.06, 'abdomen'], ['Eyes', 1.63, 'head'],
    ['RightSleeve', 1.35, 'arms'], ['LeftHand', 0.82, 'arms'],
    ['RightFoot', 0.09, 'legs'], ['LeftShorts', 0.80, 'legs'],
  ]) assert.equal(regionForContact(v1, { node, point: [0, y, 0] }), region);
});

test('v2 contacts are named like the exam service, so the popover offers only accepted movements', () => {
  for (const entry of manifest.assets.filter(asset => asset.protocol === 2)) {
    const asset = { protocol: 2, joints: entry.joints };
    // Each calibrated anchor in the manifest must classify to its own region ID.
    for (const anchor of entry.regions) {
      const contact = contactRegion(asset, { node: anchor.node, point: anchor.point });
      assert.equal([contact.side === 'midline' ? null : contact.side, ...contact.label.split(' ')].filter(Boolean).join('-'), anchor.id, `${entry.id} ${anchor.id}`);
    }
  }
  const nora = manifest.assets.find(asset => asset.id === 'adult-exam' && asset.version === 2);
  const wrist = nora.regions.find(region => region.id === 'right-wrist');
  const asset = { protocol: 2, joints: nora.joints };
  assert.equal(contactTitle(contactRegion(asset, wrist)), 'Right wrist');
  assert.equal(regionForContact(asset, wrist), 'arms');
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
