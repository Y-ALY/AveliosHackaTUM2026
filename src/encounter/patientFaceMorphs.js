import { Box3, Float32BufferAttribute, MathUtils, Mesh } from 'three';

// Brow inner/outer lift, lid closure, mouth corner lift, and jaw opening, in metres where applicable.
const poses = {
  guarded: { inner: -.004, outer: -.001, lid: .19, corner: -.0025, jaw: 0 },
  withdrawn: { inner: .0035, outer: -.0048, browIn: .0011, lid: .34, corner: -.0044, cornerDrop: .018, lipSpread: -.002 },
  annoyed: { inner: -.0045, outer: -.001, browIn: .0016, lid: .045, corner: -.002, cornerDrop: .020 },
  open: { inner: .0005, outer: .0012, lid: .025, corner: .0042, cornerDrop: .020, lipSpread: .0012 },
  relaxed: { inner: .0012, outer: .0026, lid: .10, corner: .0074, cornerDrop: .020, lipSpread: .003 },
  wince: { inner: -.004, outer: -.006, lid: .57, corner: -.004, jaw: .003 },
  distressed: { inner: .008, outer: -.004, lid: -.12, corner: -.006, jaw: .005 },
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
  const lipHeight = teethBounds.max.y - scale * .005;

  for (const mesh of [skin, eyebrows, eyelashes, teeth, tongue]) {
    if (!(mesh instanceof Mesh)) continue;
    const geometry = mesh.geometry;
    const positions = geometry.attributes.position;
    // Keep the authored jawOpen target for the audio-driven speaking animation.
    const morphs = geometry.morphAttributes.position ??= [];
    const dictionary = mesh.morphTargetDictionary ??= {};
    const influences = mesh.morphTargetInfluences ??= [];
    const left = morphs[dictionary.blink_left];
    const right = morphs[dictionary.blink_right];
    const insideMouth = mesh === teeth || mesh === tongue;
    for (const [name, { inner = 0, outer = 0, lid = 0, corner = 0, cornerDrop = 0, jaw: opening = 0,
      browIn = Math.max(0, lid) * .005, lipSpread = 0 }] of Object.entries(poses)) {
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
        // The visible lip corners sit below the estimate from the teeth mesh.
        const corners = mesh === skin ? front * bell(mouth + cornerDrop, .013) * bell(breadth - .022, .012) : 0;
        const jaw = mesh === skin || insideMouth
          ? (insideMouth ? 1 : front) * MathUtils.smoothstep(-mouth, -.001, .006)
            * (1 - MathUtils.smoothstep(-mouth, .031, .063)) * bell(breadth, .045) : 0;
        const blink = axis => (left?.[axis](i) ?? 0) + (right?.[axis](i) ?? 0);
        delta[i * 3] = lid * blink('getX') + Math.sign(x) * (lipSpread * corners - browIn * brow) * scale;
        delta[i * 3 + 1] = lid * blink('getY') + scale * (MathUtils.lerp(inner, outer, tail) * brow + corner * corners - opening * jaw);
        delta[i * 3 + 2] = lid * blink('getZ') - scale * .16 * opening * jaw;
      }
      const target = new Float32BufferAttribute(delta, 3);
      target.name = name;
      // GLTFLoader stores authored names on the mesh, independently of the attributes.
      const index = dictionary[name] ?? morphs.length;
      morphs[index] = target;
      dictionary[name] = index;
      influences[index] ??= 0;
    }
    geometry.morphTargetsRelative = true;
  }
}
