import {
  Bone, Color, CylinderGeometry, DoubleSide, Group, MathUtils, Matrix4, Mesh, MeshPhysicalMaterial, MeshStandardMaterial,
  SkinnedMesh, Vector3,
  type Material, type Object3D, type WebGLProgramParametersWithUniforms,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * What the student sees while pressing: the skin gives under a gloved fingertip, blanches under the pressure and
 * flushes for a moment after release. All patient meshes share one model space, so one set of uniforms serves the
 * skin and the clothes.
 */
export function createPressUniforms() {
  return {
    uPressPoint: { value: new Vector3() },
    uPressNormal: { value: new Vector3(0, 0, 1) },
    uPressDepth: { value: 0 },
    uPressRadius: { value: .014 },
    uPressBlanch: { value: 0 },
    uFlushPoint: { value: new Vector3() },
    uFlushNormal: { value: new Vector3(0, 0, 1) },
    uFlush: { value: 0 },
  };
}
export type PressUniforms = ReturnType<typeof createPressUniforms>;

const FACING = (normal: string, uniform: string) => `smoothstep(-0.15, 0.45, dot(normalize(${normal}), ${uniform}))`;

/** Dent the surface around the press point, tilting the normals so the light shows the dimple. */
export function addPressDeformation(material: Material, uniforms: PressUniforms, skin: boolean) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform vec3 uPressPoint; uniform vec3 uPressNormal; uniform float uPressDepth; uniform float uPressRadius;
uniform vec3 uFlushPoint; uniform vec3 uFlushNormal;
varying float vPressDent; varying float vFlushArea;`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
vec3 pressRel = position - uPressPoint;
float pressRadius2 = uPressRadius * uPressRadius;
float pressFacing = ${FACING('objectNormal', 'uPressNormal')};
float pressDent = exp(-dot(pressRel, pressRel) / pressRadius2) * pressFacing;
vec3 pressGrad = -2.0 * pressRel / pressRadius2 * pressDent;
pressGrad -= uPressNormal * dot(pressGrad, uPressNormal);
objectNormal = normalize(objectNormal + pressGrad * uPressDepth);
vec3 flushRel = position - uFlushPoint;
vFlushArea = exp(-dot(flushRel, flushRel) / (pressRadius2 * 2.2)) * ${FACING('objectNormal', 'uFlushNormal')};`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
float pressDistance = length(pressRel);
float pressRim = exp(-pow((pressDistance - 1.7 * uPressRadius) / (0.6 * uPressRadius), 2.0)) * pressFacing;
transformed -= uPressNormal * uPressDepth * (pressDent - 0.12 * pressRim);
vPressDent = pressDent;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uPressBlanch; uniform float uFlush;
varying float vPressDent; varying float vFlushArea;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
${skin ? `diffuseColor.rgb = mix(diffuseColor.rgb, min(diffuseColor.rgb * vec3(1.1, 1.06, 1.04) + vec3(.07, .055, .05), vec3(1.0)),
  clamp(uPressBlanch * vPressDent, 0.0, 1.0) * .8);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.03, .78, .76), clamp(uFlush * vFlushArea, 0.0, 1.0) * .55);` : ''}`);
  };
  const key = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${key()}|press:${skin ? 'skin' : 'cloth'}`;
  material.needsUpdate = true;
}

/** Nitrile-glove blue: what a student's hand looks like on a ward. */
const GLOVE = new Color(0x7fa3df);

/** A limb under the hands: its centre line at the contact, the direction toward the trunk, and its radius. */
export interface Grip { center: Vector3; axis: Vector3; radius: number }
type Pose = 'point' | 'cradle';

/**
 * Finger flexion in degrees per joint. "point" palpates with the pad of a slightly bent index finger, the others
 * tucked in. "cradle" is the other hand steadying a limb from behind, fingers curled around it.
 */
const POSES: Record<Pose, Record<string, number>> = {
  point: {
    'index-finger-phalanx-proximal': 18, 'index-finger-phalanx-intermediate': 22, 'index-finger-phalanx-distal': 10,
    'middle-finger-phalanx-proximal': 55, 'middle-finger-phalanx-intermediate': 80, 'middle-finger-phalanx-distal': 45,
    'ring-finger-phalanx-proximal': 70, 'ring-finger-phalanx-intermediate': 90, 'ring-finger-phalanx-distal': 50,
    'pinky-finger-phalanx-proximal': 75, 'pinky-finger-phalanx-intermediate': 90, 'pinky-finger-phalanx-distal': 50,
    'thumb-metacarpal': 12, 'thumb-phalanx-proximal': 30, 'thumb-phalanx-distal': 25,
  },
  cradle: {
    'index-finger-phalanx-proximal': 38, 'index-finger-phalanx-intermediate': 50, 'index-finger-phalanx-distal': 35,
    'middle-finger-phalanx-proximal': 40, 'middle-finger-phalanx-intermediate': 52, 'middle-finger-phalanx-distal': 35,
    'ring-finger-phalanx-proximal': 42, 'ring-finger-phalanx-intermediate': 54, 'ring-finger-phalanx-distal': 35,
    'pinky-finger-phalanx-proximal': 44, 'pinky-finger-phalanx-intermediate': 55, 'pinky-finger-phalanx-distal': 35,
    'thumb-metacarpal': 10, 'thumb-phalanx-proximal': 20, 'thumb-phalanx-distal': 15,
  },
};
/** The pressing fingertip meets the skin at about 45°, knuckles up. */
const TILT = MathUtils.degToRad(45);
const FLEX_AXIS = new Vector3(1, 0, 0);
/**
 * The rig's joints are all children of the armature, not of each other, so bending a joint has to carry the rest
 * of its finger along: each chain runs from the wrist to the tip.
 */
const CHAINS = [
  ['wrist', 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
  ...['index', 'middle', 'ring', 'pinky'].map(finger => ['wrist', ...['metacarpal', 'phalanx-proximal', 'phalanx-intermediate',
    'phalanx-distal', 'tip'].map(joint => `${finger}-finger-${joint}`)]),
];
const KNUCKLES = ['wrist', 'index-finger-phalanx-proximal', 'middle-finger-phalanx-proximal', 'ring-finger-phalanx-proximal',
  'pinky-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'middle-finger-phalanx-intermediate',
  'thumb-phalanx-proximal', 'middle-finger-tip', 'ring-finger-tip'];

const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;
type Finger = typeof FINGERS[number];

/** The transform of a descendant relative to an ancestor, from local matrices only. */
function relativeMatrix(object: Object3D, ancestor: Object3D, target: Matrix4) {
  target.identity();
  for (let node: Object3D | null = object; node && node !== ancestor; node = node.parent) {
    node.updateMatrix();
    target.premultiply(node.matrix);
  }
  return target;
}

/** One gloved hand (an MIT-licensed WebXR hand rig, assets/hands) with a cuff and a coat sleeve. */
function loadHand(url: string, glove: Material, coat: Material) {
  const root = new Group();
  root.visible = false;
  const bones = new Map<string, Bone>();
  const rest = new Map<string, Matrix4>();
  const state = { ready: false, disposed: false, applied: '' };
  void new GLTFLoader().loadAsync(url).then(gltf => {
    if (state.disposed) return;
    gltf.scene.traverse(object => {
      if (object instanceof Bone) {
        object.updateMatrix();
        bones.set(object.name, object);
        rest.set(object.name, object.matrix.clone());
      }
      if (object instanceof SkinnedMesh) {
        (object.material as Material).dispose();
        object.material = glove;
        object.frustumCulled = false;
        object.renderOrder = 2;
      }
    });
    const wristBone = bones.get('wrist');
    const knuckle = bones.get('middle-finger-metacarpal');
    if (wristBone && knuckle) {
      // The hand belongs to an arm instead of ending at the wrist.
      const start = new Vector3().setFromMatrixPosition(wristBone.matrix);
      const along = start.clone().sub(new Vector3().setFromMatrixPosition(knuckle.matrix)).normalize();
      const sleeve = (radiusStart: number, radiusEnd: number, length: number, from: number, look: Material) => {
        const mesh = new Mesh(new CylinderGeometry(radiusEnd, radiusStart, length, 24, 1, true), look);
        mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), along);
        mesh.position.copy(start).addScaledVector(along, from + length / 2);
        mesh.renderOrder = 2;
        mesh.frustumCulled = false;
        gltf.scene.add(mesh);
      };
      sleeve(.026, .029, .07, -.012, glove);
      sleeve(.036, .043, .34, .05, coat);
    }
    root.add(gltf.scene);
    state.ready = true;
  }).catch(() => { /* Without the hands the dent, gauge and patient still show the press. */ });

  const flex = new Matrix4();
  const offset = new Matrix4();
  const posed = new Matrix4();
  const parentPosed = new Matrix4();
  const scale = new Vector3();
  const scratch = new Matrix4();
  return {
    root,
    get ready() { return state.ready; },
    /** Bend the fingers into a pose, each curled by its own factor (one number curls all four alike). */
    pose(name: Pose, curl: number | Partial<Record<Finger, number>>) {
      const curls = typeof curl === 'number' ? { index: curl, middle: curl, ring: curl, pinky: curl } : curl;
      const key = `${name}:${FINGERS.map(finger => (curls[finger] ?? 1).toFixed(2)).join()}`;
      if (!state.ready || key === state.applied) return;
      state.applied = key;
      for (const chain of CHAINS) {
        parentPosed.copy(rest.get(chain[0])!);
        for (let index = 1; index < chain.length; index++) {
          const joint = chain[index];
          const bone = bones.get(joint);
          const own = rest.get(joint);
          const parentRest = rest.get(chain[index - 1]);
          if (!bone || !own || !parentRest) break;
          // The joint keeps its rest offset from the previous joint, then bends toward the palm.
          offset.copy(parentRest).invert().multiply(own);
          const finger = FINGERS.find(each => joint.startsWith(`${each}-`));
          const degrees = (POSES[name][joint] ?? 0) * (finger ? curls[finger] ?? 1 : 1);
          flex.makeRotationAxis(FLEX_AXIS, -MathUtils.degToRad(degrees));
          posed.multiplyMatrices(parentPosed, offset).multiply(flex);
          posed.decompose(bone.position, bone.quaternion, scale);
          parentPosed.copy(posed);
        }
      }
    },
    /** A joint's transform in the hand's own space. */
    joint(name: string, target = scratch) {
      const bone = bones.get(name);
      return bone ? relativeMatrix(bone, root, target) : null;
    },
    dispose() {
      state.disposed = true;
      root.traverse(object => { if (object instanceof Mesh) object.geometry.dispose(); });
    },
  };
}
type Hand = ReturnType<typeof loadHand>;

/**
 * The student's gloved hands, placed in the patient's model space each frame. The right index finger presses with
 * its pad; on a limb, the left hand steadies it from behind, a little toward the trunk, fingers curled around it.
 */
export function createExaminerHands(rightUrl: string, leftUrl: string) {
  const glove = new MeshPhysicalMaterial({ color: GLOVE, roughness: .46, clearcoat: .3, clearcoatRoughness: .45, sheen: .5,
    sheenColor: new Color(0xd6e4ff) });
  const coat = new MeshStandardMaterial({ color: 0xf4f6f6, roughness: .85, side: DoubleSide });
  const right = loadHand(rightUrl, glove, coat);
  const left = loadHand(leftUrl, glove, coat);
  const hands = new Group();
  hands.name = 'press-hand';
  hands.add(right.root, left.root);

  const m = new Matrix4();
  const tip = new Vector3();
  const dorsal = new Vector3();
  const back = new Vector3();
  const pad = new Vector3();
  const a1 = new Vector3();
  const a2 = new Vector3();
  const a3 = new Vector3();
  const b1 = new Vector3();
  const b2 = new Vector3();
  const b3 = new Vector3();
  const local = new Matrix4();
  const world = new Matrix4();
  const rotation = new Matrix4();
  const roll = new Matrix4();
  const trial = new Matrix4();
  const point = new Vector3();
  const reach = new Vector3();
  const padWorld = new Vector3();
  let rolled = { key: '', angle: 0 };

  /** The turn about the skin normal that keeps the knuckles out of the skin and the hand on the student's side. */
  function bestRoll(normal: Vector3) {
    const joints = KNUCKLES.flatMap(name => {
      const matrix = right.joint(name, m);
      return matrix ? [new Vector3().setFromMatrixPosition(matrix).sub(pad)] : [];
    });
    const wrist = joints[0];
    let best = { angle: 0, cost: Infinity };
    for (let step = 0; step < 36; step++) {
      const angle = step / 36 * Math.PI * 2;
      trial.makeRotationAxis(normal, angle).multiply(rotation);
      let cost = 0;
      for (const joint of joints) {
        const height = point.copy(joint).applyMatrix4(trial).dot(normal);
        if (height < .004) cost += (.004 - height) ** 2 * 4e3;
      }
      if (wrist) cost -= point.copy(wrist).applyMatrix4(trial).normalize().dot(reach) * .8;
      if (cost < best.cost) best = { angle, cost };
    }
    return best.angle;
  }

  function pressWithFinger(contact: Vector3, normal: Vector3, toCamera: Vector3, screenRight: Vector3, depth: number, squeeze: number) {
    right.pose('point', 1 + .25 * squeeze);
    const tipMatrix = right.joint('index-finger-tip', m);
    if (!tipMatrix) return;
    tip.setFromMatrixPosition(tipMatrix);
    const distal = right.joint('index-finger-phalanx-distal', m)!;
    dorsal.setFromMatrixColumn(distal, 1).normalize();
    back.setFromMatrixColumn(distal, 2).normalize();
    // Out of the skin: the back of the last phalanx tilted up toward the knuckles.
    a1.copy(dorsal).multiplyScalar(Math.cos(TILT)).addScaledVector(back, Math.sin(TILT)).normalize();
    a2.copy(back).addScaledVector(a1, -back.dot(a1)).normalize();
    a3.crossVectors(a1, a2);
    // A right hand reaches in from the lower right of the screen, toward the student.
    reach.copy(screenRight).multiplyScalar(.75).addScaledVector(toCamera, .45);
    b1.copy(normal);
    b2.copy(reach).addScaledVector(b1, -reach.dot(b1));
    if (b2.lengthSq() < 1e-8) b2.set(0, 1, 0).addScaledVector(b1, -b1.y);
    b2.normalize();
    b3.crossVectors(b1, b2);
    rotation.multiplyMatrices(world.makeBasis(b1, b2, b3), local.makeBasis(a1, a2, a3).transpose());
    // The pad sits a little behind the very tip, on the palm side of the last phalanx.
    pad.copy(tip).addScaledVector(back, .007).addScaledVector(dorsal, -.0062);
    const key = contact.toArray().map(value => value.toFixed(4)).join();
    if (key !== rolled.key) rolled = { key, angle: bestRoll(normal) };
    rotation.premultiply(roll.makeRotationAxis(normal, rolled.angle));
    right.root.quaternion.setFromRotationMatrix(rotation);
    right.root.position.copy(contact).addScaledVector(normal, -depth).sub(padWorld.copy(pad).applyQuaternion(right.root.quaternion));
    right.root.visible = true;
  }

  const palm = new Vector3();
  const knuckle = new Vector3();
  const behind = new Vector3();
  let fitted: { key: string; curls: Record<Finger, number> } = { key: '', curls: { index: 1, middle: 1, ring: 1, pinky: 1 } };
  const tipAt = new Vector3();
  /** How far a fingertip is from lying on the limb's surface, with sinking in counting more. */
  function misfit(grip: Grip, finger: Finger) {
    tipAt.setFromMatrixPosition(left.joint(`${finger}-finger-tip`, m)!).applyQuaternion(left.root.quaternion)
      .add(left.root.position).sub(grip.center);
    tipAt.addScaledVector(grip.axis, -tipAt.dot(grip.axis));
    const gap = tipAt.length() - grip.radius;
    return gap < 0 ? gap * gap * 6 : gap * gap;
  }
  function steadyLimb(grip: Grip, toCamera: Vector3, screenRight: Vector3, squeeze: number) {
    // Curl each finger until it lies on this limb, once per spot; they close a little more as the press firms.
    const key = `${grip.center.toArray().map(value => value.toFixed(4))}:${grip.radius.toFixed(4)}`;
    if (key !== fitted.key) {
      const best = Object.fromEntries(FINGERS.map(finger => [finger, { curl: 1, cost: Infinity }])) as Record<Finger, { curl: number; cost: number }>;
      for (let curl = .4; curl <= 1.81; curl += .1) {
        left.pose('cradle', curl);
        cradle(grip, toCamera, screenRight);
        for (const finger of FINGERS) {
          const cost = misfit(grip, finger);
          if (cost < best[finger].cost) best[finger] = { curl, cost };
        }
      }
      fitted = { key, curls: Object.fromEntries(FINGERS.map(finger => [finger, best[finger].curl])) as Record<Finger, number> };
    }
    left.pose('cradle', Object.fromEntries(FINGERS.map(finger => [finger, fitted.curls[finger] * (1 + .05 * squeeze)])));
    cradle(grip, toCamera, screenRight);
  }
  function cradle(grip: Grip, toCamera: Vector3, screenRight: Vector3) {
    const base = left.joint('middle-finger-metacarpal', m);
    if (!base) return;
    palm.setFromMatrixPosition(base);
    // Palm side (its local -Y) toward the limb, fingers running round it, knuckles along it.
    a1.setFromMatrixColumn(base, 1).normalize().negate();
    knuckle.setFromMatrixPosition(left.joint('middle-finger-phalanx-proximal', m)!);
    palm.lerp(knuckle, .5);
    a2.copy(knuckle).sub(palm).addScaledVector(a1, -knuckle.clone().sub(palm).dot(a1)).normalize();
    a3.crossVectors(a1, a2);
    // From behind the limb, as the student sees it, a hand's breadth toward the trunk from the contact.
    behind.copy(toCamera).addScaledVector(grip.axis, -toCamera.dot(grip.axis)).negate();
    if (behind.lengthSq() < 1e-8) behind.set(0, 0, -1);
    behind.normalize();
    b1.copy(behind).negate();
    b2.crossVectors(grip.axis, b1);
    if (b2.dot(screenRight) < 0) b2.negate();
    b3.crossVectors(b1, b2);
    rotation.multiplyMatrices(world.makeBasis(b1, b2, b3), local.makeBasis(a1, a2, a3).transpose());
    left.root.quaternion.setFromRotationMatrix(rotation);
    point.copy(grip.center).addScaledVector(grip.axis, .07).addScaledVector(behind, grip.radius + .012);
    left.root.position.copy(point).sub(padWorld.copy(palm).applyQuaternion(left.root.quaternion));
    left.root.visible = true;
  }


  /**
   * contact and normal in model space; toCamera and screenRight the directions to the camera and to the right of
   * the screen, also in model space.
   */
  function place(contact: Vector3, normal: Vector3, toCamera: Vector3, screenRight: Vector3, depth: number,
    grip: Grip | null, squeeze: number) {
    if (!right.ready) return;
    hands.visible = true;
    pressWithFinger(contact, normal, toCamera, screenRight, depth, squeeze);
    if (grip && left.ready) steadyLimb(grip, toCamera, screenRight, squeeze);
    else left.root.visible = false;
  }

  function hide() {
    hands.visible = false;
    rolled = { key: '', angle: 0 };
    fitted = { ...fitted, key: '' };
  }

  function dispose() {
    right.dispose();
    left.dispose();
    glove.dispose();
    coat.dispose();
  }

  return { hand: hands, place, hide, dispose };
}
