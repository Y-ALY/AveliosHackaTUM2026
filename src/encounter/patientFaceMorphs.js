import { Box3, Float32BufferAttribute, MathUtils, Mesh } from 'three';
import { splitPatientMouth } from './patientMouth.js';

// Brow inner/outer lift, lid closure, mouth corner lift, and jaw opening, in metres where applicable.
const poses = {
  guarded: { inner: -.004, outer: -.001, lid: .19, corner: -.0025, jaw: 0 },
  annoyed: { inner: -.008, outer: .002, lid: .37, corner: -.005, jaw: 0 },
  open: { inner: .002, outer: .005, lid: -.12, corner: .006, jaw: .002 },
  wince: { inner: -.004, outer: -.006, lid: .57, corner: -.004, jaw: .003 },
  distressed: { inner: .008, outer: -.004, lid: -.12, corner: -.006, jaw: .005 },
  jawOpen: { inner: 0, outer: 0, lid: 0, corner: 0, jaw: .016 },
  lipRound: { lips: 'round' },
  lipSpread: { lips: 'spread' },
  lipClose: { lips: 'close' },
};
const bell = (value, radius) => Math.exp(-((value / radius) ** 2));

export function addPatientFaceMorphs(model) {
  const skin = model.getObjectByName('Skin');
  const eyebrows = model.getObjectByName('Eyebrows-detail');
  const eyelashes = model.getObjectByName('Eyelashes-detail');
  const eyes = model.getObjectByName('Eyes-detail');
  const teeth = model.getObjectByName('Teeth-detail');
  const tongue = model.getObjectByName('Tongue-detail');
  // The textured patients have neutral coordinates and paired blink shapes.
  // Historical procedural patients ship their own expressions.
  if (!eyes || !(skin instanceof Mesh) || skin.morphTargetDictionary?.blink_left === undefined || !eyebrows || !teeth) return;
  const eyeBounds = new Box3().setFromObject(eyes);
  const browBounds = new Box3().setFromObject(eyebrows);
  const teethBounds = new Box3().setFromObject(teeth);
  const scale = eyeBounds.max.x / .045;
  if (!Number.isFinite(scale) || scale <= 0) return;
  const faceDepth = eyeBounds.max.z;
  const browHeight = (browBounds.min.y + browBounds.max.y) / 2;
  const estimatedLipHeight = teethBounds.max.y - scale * .005;
  const seam = splitPatientMouth(skin, model, scale, estimatedLipHeight);
  const lipHeight = seam?.height ?? estimatedLipHeight;

  for (const mesh of [skin, eyebrows, eyelashes, teeth, tongue]) {
    if (!(mesh instanceof Mesh)) continue;
    const geometry = mesh.geometry;
    const positions = geometry.attributes.position;
    const morphs = geometry.morphAttributes.position ??= [];
    const left = morphs[mesh.morphTargetDictionary?.blink_left];
    const right = morphs[mesh.morphTargetDictionary?.blink_right];
    const insideMouth = mesh === teeth || mesh === tongue;
    for (const [name, { inner = 0, outer = 0, lid = 0, corner = 0, jaw: opening = 0, lips }] of Object.entries(poses)) {
      if (lips && mesh !== skin) continue;
      if ((insideMouth && !opening) || (mesh === eyelashes && !lid) || (mesh === eyebrows && !inner)) continue;
      const delta = new Float32Array(positions.count * 3);
      for (let i = 0; i < positions.count; i++) {
        const x = positions.getX(i) / scale;
        const breadth = Math.abs(x);
        const y = positions.getY(i);
        const z = (positions.getZ(i) - faceDepth) / scale;
        const front = MathUtils.smoothstep(z, -.065, -.019);
        const brow = mesh === skin || mesh === eyebrows
          ? front * bell((y - browHeight) / scale, .013) * bell(breadth - .032, .033) : 0;
        const tail = MathUtils.smoothstep(breadth, .016, .052);
        const mouth = (y - lipHeight) / scale;
        const corners = mesh === skin ? front * bell(mouth, .013) * bell(breadth - .022, .012) : 0;
        const jaw = mesh === skin || insideMouth
          ? (insideMouth ? 1 : front) * MathUtils.smoothstep(-mouth, -.001, .006)
            * (1 - MathUtils.smoothstep(-mouth, .031, .063)) * bell(breadth, .045) : 0;
        const blink = axis => (left?.[axis](i) ?? 0) + (right?.[axis](i) ?? 0);
        const lip = front * bell(mouth, .010) * bell(breadth, .032);
        const lipWidth = lips === 'round' ? -.0075 : lips === 'spread' ? .006 : 0;
        const closure = lips === 'close' ? -.58 * mouth * lip : 0;
        let openingWeight = jaw;
        if (mesh === skin && seam) {
          const width = 1 - MathUtils.smoothstep(Math.abs(positions.getX(i)), seam.halfWidth * .48, seam.halfWidth);
          if (seam.lower.has(i)) openingWeight = width;
          else if (seam.upper.has(i)) openingWeight = 0;
        }
        delta[i * 3] = lid * blink('getX') + Math.sign(x) * (lipWidth * corners - Math.max(0, lid) * .005 * brow) * scale;
        delta[i * 3 + 1] = lid * blink('getY') + scale * (MathUtils.lerp(inner, outer, tail) * brow + corner * corners - opening * openingWeight + closure);
        delta[i * 3 + 2] = lid * blink('getZ') + scale * ((lips === 'round' ? .0065 * lip : 0) - .16 * opening * openingWeight);
      }
      const target = new Float32BufferAttribute(delta, 3);
      target.name = name;
      morphs.push(target);
    }
    geometry.morphTargetsRelative = true;
    mesh.updateMorphTargets();
  }
}
