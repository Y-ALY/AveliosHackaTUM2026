import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ACESFilmicToneMapping, CanvasTexture, DirectionalLight, HemisphereLight, MathUtils, Matrix4, Mesh, MeshBasicMaterial,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, Raycaster, Scene, SphereGeometry, Spherical, Texture, Triangle,
  Vector2, Vector3, WebGLRenderer, type Face, type Material, type Object3D,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PatientAsset, PatientCamera } from '../patientAssets';
import type { PatientAffect } from '../../shared/patient-affect.js';
import { addPatientFaceMorphs } from '../encounter/patientFaceMorphs.js';
import {
  GRIP_REGIONS, HOLD_MS, LEVEL_LABEL, forcePressure, indentDepth, levelFor, pressureSource, rampPressure,
  type PressLevel,
} from '../exam/palpation';
import { addPressDeformation, createExaminerHands, createPressUniforms, type Grip } from '../exam/pressVisuals';
import rightGloveUrl from '../../assets/hands/glove-right.glb?url';
import leftGloveUrl from '../../assets/hands/glove-left.glb?url';
import './PatientModel.css';
import { speechLevel } from '../voice/speechLevel';

type View = 'face' | 'body';
type LoadStatus = 'loading' | 'ready' | 'failed';
export type PatientExpression = PatientAffect;
const morphTargets = ['guarded', 'withdrawn', 'open', 'relaxed', 'distressed', 'wince', 'annoyed', 'jawOpen', 'blink', 'blink_left', 'blink_right'] as const;
const expressions: Record<PatientExpression, Partial<Record<typeof morphTargets[number], number>>> = {
  neutral: {}, guarded: { guarded: 1 }, open: { open: 1 }, wince: { wince: 1 },
  distressed: { distressed: .75, wince: .26 },
  annoyed: { guarded: .92, wince: .38 },
  withdrawn: { guarded: .64, distressed: .36 },
  relaxed: { open: 1.45 },
};
const directPoses = new Set<PatientExpression>(['annoyed', 'withdrawn', 'relaxed']);
const blinkTargets = new Set<string>(['blink', 'blink_left', 'blink_right']);
const BREATH_MS = 3800;

export interface PatientModelHit {
  point: [number, number, number];
  node: string;
}

/** Press and hold on the body: the exam decides whether a press may start and what each level means. */
export interface PressHandlers {
  /** A press is about to start here. Return false to refuse it, or the limb to grip with the other fingers. */
  start(hit: PatientModelHit): false | { grip?: { side: 'left' | 'right'; label: string } };
  /** The press reached a harder level. */
  level(level: PressLevel, pressure: number): void;
  /** The press ended: released by the student, pulled away from by the patient, or cancelled by the browser. */
  end(peak: PressLevel, reason: 'released' | 'pulled' | 'cancelled'): void;
}
const RANK: Record<PressLevel, number> = { light: 0, firm: 1, deep: 2 };

interface PatientModelProps {
  asset: Pick<PatientAsset, 'url' | 'cameras'> & Partial<Pick<PatientAsset, 'protocol' | 'joints'>>;
  view: View;
  name: string;
  expression?: PatientExpression;
  speaking?: boolean;
  /** A persistent marker in model space, e.g. the spot selected for the next question. */
  marker?: [number, number, number];
  onHit?: (hit: PatientModelHit) => void;
  pins?: { id: string; label: string; point: [number, number, number] }[];
  /** Press and hold to palpate. Without handlers, a long press is an ordinary click. */
  onPress?: PressHandlers;
  /** Increase to make the patient pull away from the current press, which ends it. */
  pullAway?: number;
}

function disposeModel(model: Object3D) {
  const materials = new Set<Material>();
  model.traverse(object => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    const meshMaterials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of meshMaterials) materials.add(material);
  });
  const textures = new Set<Texture>();
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {
    if (typeof ImageBitmap !== 'undefined' && texture.source.data instanceof ImageBitmap) texture.source.data.close();
    texture.dispose();
  }
}

/** Protocol 2 assets accept contacts only on the body and garment surfaces. */
const examSurfaces = new Set(['Skin', 'Dress', 'Top', 'Bottom']);

function shadowMap() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d')!;
  const shade = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  shade.addColorStop(0, 'rgba(36,43,38,.26)');
  shade.addColorStop(.5, 'rgba(36,43,38,.13)');
  shade.addColorStop(1, 'rgba(36,43,38,0)');
  context.fillStyle = shade;
  context.fillRect(0, 0, 64, 64);
  return new CanvasTexture(canvas);
}

function raycastable(object: Object3D, root: Object3D) {
  if (!(object instanceof Mesh) || !object.name) return false;
  for (let parent: Object3D | null = object; parent; parent = parent.parent) {
    // The student's own gloved hand is not part of the patient.
    if (!parent.visible || parent.name === 'press-hand') return false;
    if (parent === root) return true;
  }
  return false;
}

export default function PatientModel({ asset, view, name, expression = 'neutral', speaking = false, marker: selected, onHit, pins, onPress, pullAway = 0 }: PatientModelProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const gauge = useRef<HTMLDivElement>(null);
  const [pressStatus, setPressStatus] = useState('');
  const pressHandler = useRef(onPress);
  const pullAwayControl = useRef<(() => void) | null>(null);
  const joints = useRef(asset.joints);
  joints.current = asset.joints;
  const cameraControl = useRef<((view: View, preset: PatientCamera) => void) | null>(null);
  const poseControl = useRef<((pose: PatientExpression, talking: boolean) => void) | null>(null);
  const hitHandler = useRef(onHit);
  const pinLayer = useRef<HTMLDivElement>(null);
  const findingPins = useRef(pins);
  const redraw = useRef<(() => void) | null>(null);
  const markerControl = useRef<((point: PatientModelHit['point'] | undefined) => void) | null>(null);
  const selectedPoint = useRef(selected);
  selectedPoint.current = selected;
  const protocol = asset.protocol ?? 1;
  const [status, setStatus] = useState<LoadStatus>('loading');

  useLayoutEffect(() => {
    findingPins.current = pins;
    if (pins?.length) redraw.current?.();
  }, [pins]);

  useEffect(() => { hitHandler.current = onHit; }, [onHit]);
  useEffect(() => { pressHandler.current = onPress; }, [onPress]);

  useEffect(() => {
    const container = viewport.current;
    const contactMarker = marker.current;
    const pressGauge = gauge.current;
    if (!container || !contactMarker || !pressGauge) return;

    setStatus('loading');
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ alpha: true, antialias: true });
    } catch {
      setStatus('failed');
      return;
    }

    const gl = renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
    // Software WebGL renders at a lower pixel ratio and frame rate.
    const software = /swiftshader|llvmpipe|software/i.test(rendererName);
    renderer.transmissionResolutionScale = .4;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    const canvas = renderer.domElement;
    canvas.setAttribute('aria-hidden', 'true');
    container.append(canvas);

    const scene = new Scene();
    const room = new RoomEnvironment();
    const pmrem = new PMREMGenerator(renderer);
    const environment = pmrem.fromScene(room, .07, .1, 100, { size: 128 });
    pmrem.dispose();
    room.dispose();
    scene.environment = environment.texture;
    scene.environmentIntensity = .44;
    const groundMap = shadowMap();
    const ground = new Mesh(new PlaneGeometry(1.1, .65), new MeshBasicMaterial({
      map: groundMap, depthWrite: false, transparent: true, toneMapped: false,
    }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -.002, .045);
    scene.add(ground);
    const camera = new PerspectiveCamera(40, 1, .025, 20);
    const key = new DirectionalLight(0xfff2e9, 1.85);
    key.position.set(-2, 4, 4);
    const fill = new DirectionalLight(0xe8f3ff, .8);
    fill.position.set(3, 1.8, 4);
    const separation = new DirectionalLight(0xfff6f0, .8);
    separation.position.set(1, 4, -3);
    scene.add(new HemisphereLight(0xf8fbff, 0xdbd3c8, 1.15), key, fill, separation);

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = false;
    controls.zoomToCursor = false;
    controls.enablePan = false;
    controls.minDistance = .18;
    controls.maxDistance = 8;
    controls.maxTargetRadius = 2;

    let disposed = false;
    let contextLost = false;
    let modelStatus: LoadStatus = 'loading';
    let frame = 0;
    let activeView: View = 'face';
    let baseFov = 40;
    let model: Object3D | undefined;
    const motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const morphs: {
      name: typeof morphTargets[number];
      weights: number[];
      index: number;
      hasBlink: boolean;
      dictionary: Record<string, number> | undefined;
      poseWeight: number;
    }[] = [];
    let pose: PatientExpression = 'neutral';
    let poseStarted = -Infinity;
    let headTilt = 0;
    let headTurn = 0;
    let talking = false;
    let jawLevel = 0;
    let breathStart = -Infinity;
    let lastFrame = 0;
    let blinkAt = performance.now() + 2500;
    let placeMarker: (() => void) | undefined;
    let markerTimer: ReturnType<typeof setTimeout> | undefined;
    const hideMarker = () => {
      clearTimeout(markerTimer);
      placeMarker = undefined;
      contactMarker.hidden = true;
    };

    // Press and hold: the pressure, the skin giving under a gloved fingertip, and the patient's flinch.
    const pressUniforms = createPressUniforms();
    // The examiner's hands load only where the student can press: the body view, once the patient is there.
    let glove: ReturnType<typeof createExaminerHands> | null = null;
    const ensureHands = () => {
      if (glove || !model || !pressHandler.current) return;
      glove = createExaminerHands(rightGloveUrl, leftGloveUrl);
      model.add(glove.hand);
    };
    interface ActivePress {
      id: number; pointerType: string; began: number; last: number; pressure: number;
      /** Real pressure from a pen, touch screen or Force Touch trackpad; null while it comes from holding still. */
      hardware: number | null;
      level: PressLevel; peak: PressLevel; point: Vector3; normal: Vector3; grip: Grip | null;
    }
    let press: ActivePress | null = null;
    let settle: { at: number; depth: number; blanch: number } | null = null;
    let flush: { at: number; amount: number } | null = null;
    let flinch: { at: number; direction: Vector3 } | null = null;
    let pressTimer: ReturnType<typeof setTimeout> | undefined;
    let pressSource = pressureSource();
    // The latest pressure a pointer reported, so a pen presses as hard as it touched down from the first frame.
    let pointerPressure = 0;
    const toCamera = new Vector3();
    const screenRight = new Vector3();
    const gaugePoint = new Vector3();
    const gaugeLabel = pressGauge.querySelector('span');
    const vibrate = (pattern: number | number[]) => { try { navigator.vibrate?.(pattern); } catch { /* Haptics are optional. */ } };

    const animatePress = (now: number) => {
      const patient = model;
      if (!patient) return;
      if (press) {
        const dt = Math.min(64, Math.max(0, now - press.last));
        press.last = now;
        const source = press.hardware ?? rampPressure(now - press.began);
        press.pressure += (source - press.pressure) * Math.min(1, dt / 90);
        // Hysteresis keeps a hand resting on a boundary from flickering between levels.
        const next = levelFor(press.pressure + (RANK[levelFor(press.pressure)] < RANK[press.level] ? .04 : 0));
        if (next !== press.level) {
          press.level = next;
          if (RANK[next] > RANK[press.peak]) {
            press.peak = next;
            vibrate(next === 'deep' ? 18 : 10);
          }
          if (gaugeLabel) gaugeLabel.textContent = LEVEL_LABEL[next];
          setPressStatus(`${LEVEL_LABEL[next]} pressure`);
          pressHandler.current?.level(next, press.pressure);
        }
        pressUniforms.uPressDepth.value = indentDepth(press.pressure);
        pressUniforms.uPressBlanch.value = press.pressure;
        toCamera.copy(camera.position);
        patient.worldToLocal(toCamera).sub(press.point).normalize();
        screenRight.set(1, 0, 0).transformDirection(camera.matrixWorld)
          .transformDirection(new Matrix4().copy(patient.matrixWorld).invert());
        glove?.place(press.point, press.normal, toCamera, screenRight, pressUniforms.uPressDepth.value, press.grip, press.pressure);
        // Finding pins would sit on top of the fingertip.
        if (pinLayer.current) pinLayer.current.style.visibility = 'hidden';
        gaugePoint.copy(press.point);
        patient.localToWorld(gaugePoint).project(camera);
        pressGauge.style.left = `${50 * (1 + gaugePoint.x)}%`;
        pressGauge.style.top = `${50 * (1 - gaugePoint.y)}%`;
        pressGauge.style.setProperty('--pressure', press.pressure.toFixed(3));
        pressGauge.dataset.level = press.level;
        pressGauge.hidden = false;
      } else if (settle) {
        // The skin springs back and the pale patch fills again within a fraction of a second.
        const age = now - settle.at;
        pressUniforms.uPressDepth.value = settle.depth * Math.exp(-age / 70);
        pressUniforms.uPressBlanch.value = settle.blanch * Math.exp(-age / 90);
        if (age > 600) {
          settle = null;
          pressUniforms.uPressDepth.value = pressUniforms.uPressBlanch.value = 0;
        }
      }
      if (flush) {
        // After a firm press the skin flushes for a moment, as it does on a real patient.
        const age = now - flush.at;
        pressUniforms.uFlush.value = flush.amount * Math.min(1, age / 160) * Math.exp(-Math.max(0, age - 160) / 1100);
        if (age > 4200) { flush = null; pressUniforms.uFlush.value = 0; }
      }
      // Only the flinch moves the patient sideways, so start from the resting position each frame.
      patient.position.x = patient.position.z = 0;
      if (flinch) {
        // The patient snatches the limb away from the finger, then settles back.
        const age = now - flinch.at;
        const out = age < 110 ? Math.sin(Math.PI / 2 * age / 110) : Math.exp(-(age - 110) / 240);
        if (age > 1400) flinch = null;
        else {
          patient.position.addScaledVector(flinch.direction, -.022 * out);
          patient.rotation.z += .012 * out * Math.sin(age / 28);
        }
      }
    };

    const projectedPin = new Vector3();
    const pinDirection = new Vector3();
    const pinRay = new Raycaster();
    const draw = () => {
      if (frame || disposed || contextLost) return;
      frame = requestAnimationFrame(now => {
        frame = 0;
        if (!container.clientWidth || !container.clientHeight) return;
        const reduced = motionPreference?.matches;
        // The face idles (sway and periodic blinks) while it is visible; throttle that loop.
        const idle = !!model && activeView === 'face' && !reduced;
        if (idle && now - lastFrame < (software ? 65 : 32)) { draw(); return; }
        const phase = Math.max(0, (now - breathStart) / BREATH_MS);
        const breathing = idle && phase < 1;
        const blinkPhase = MathUtils.clamp((now - breathStart - 1600) / 220, 0, 1);
        if (idle && now > blinkAt + 190) blinkAt = now + 3400 + Math.random() * 2400;
        const periodic = idle && now > blinkAt ? Math.sin(Math.PI * Math.min((now - blinkAt) / 190, 1)) : 0;
        const blink = Math.max(periodic, breathing ? (1 - Math.cos(2 * Math.PI * blinkPhase)) / 2 : 0);
        if (model) {
          const breath = idle ? (1 - Math.cos(now / BREATH_MS * 2 * Math.PI)) / 2 : 0;
          const age = now - poseStarted;
          const painful = pose === 'wince' || pose === 'distressed';
          const flinch = idle && painful && age < 460 ? Math.sin(Math.PI * age / 460) : 0;
          const nod = idle && (pose === 'open' || pose === 'relaxed') && age < 730 ? Math.sin(Math.PI * age / 730) : 0;
          const settle = Math.min(1, (now - lastFrame) / 250);
          headTilt = idle ? MathUtils.lerp(headTilt, pose === 'annoyed' ? -.028 : pose === 'guarded' ? -.023 : 0, settle) : 0;
          headTurn = idle ? MathUtils.lerp(headTurn, pose === 'withdrawn' ? .12 : pose === 'annoyed' ? .06 : 0, settle) : 0;
          model.scale.y = 1 + .0025 * breath;
          model.rotation.y = idle ? headTurn + .035 * breath + Math.sin(now / 1700) * .022 : 0;
          model.rotation.z = headTilt - .030 * flinch;
          model.rotation.x = .018 * nod;
          model.position.y = idle ? .0011 * breath : 0;
        }
        let moving = idle;
        if (model && (press || settle || flush || flinch)) {
          animatePress(now);
          moving = true;
        }
        const elapsed = MathUtils.clamp(now - lastFrame, 0, 65);
        const step = reduced ? 1 : elapsed / 180;
        // Follow the measured loudness of the patient's voice; without a meter (browser speech, scripted preview)
        // or with reduced motion, keep the generic talking motion.
        const level = talking && !reduced ? speechLevel() : undefined;
        if (level !== undefined) jawLevel += (.85 * level - jawLevel) * (.85 * level > jawLevel ? .6 : .3);
        else jawLevel = 0;
        const jaw = level !== undefined ? jawLevel : reduced ? .4 : .45 + .30 * Math.sin(now * .017) + .15 * Math.sin(now * .031);
        lastFrame = now;
        for (const morph of morphs) {
          const { name, weights, index } = morph;
          if (name === 'jawOpen') {
            weights[index] = talking ? jaw : 0;
            moving ||= talking && !reduced;
          } else if (blinkTargets.has(name)) {
            weights[index] = blink;
          } else {
            const target = directPoses.has(pose) && morph.dictionary?.[pose] !== undefined ? Number(name === pose) : expressions[pose][name] ?? 0;
            morph.poseWeight += MathUtils.clamp(target - morph.poseWeight, -step, step);
            // Crossfade the eye pose into closed lids so a blink cannot invert a squint.
            weights[index] = morph.poseWeight * (morph.hasBlink ? 1 - blink : 1);
            moving ||= morph.poseWeight !== target;
          }
        }
        renderer.render(scene, camera);
        placeMarker?.();
        const patient = model;
        if (patient && pinLayer.current && findingPins.current) {
          const markers = pinLayer.current.children;
          for (const [index, pin] of findingPins.current.entries()) {
            const el = markers[index] as HTMLElement;
            patient.localToWorld(projectedPin.fromArray(pin.point));
            pinDirection.subVectors(projectedPin, camera.position);
            // Stop 1 cm short so the pin's own surface does not hide it.
            pinRay.far = pinDirection.length() - .01;
            pinRay.set(camera.position, pinDirection.normalize());
            const { x, y, z } = projectedPin.project(camera);
            el.hidden = Math.abs(x) > 1 || Math.abs(y) > 1 || Math.abs(z) > 1
              || pinRay.intersectObject(patient).some(hit => raycastable(hit.object, patient));
            if (!el.hidden) {
              el.style.left = `clamp(14px, ${50 * (1 + x)}%, calc(100% - 14px))`;
              el.style.top = `clamp(14px, ${50 * (1 - y)}%, calc(100% - 14px))`;
            }
          }
        }
        if (moving) draw();
      });
    };
    redraw.current = draw;
    const selectionMarker = new Mesh(new SphereGeometry(.009, 16, 12), new MeshBasicMaterial({ color: 0x1f4d45 }));
    selectionMarker.visible = false;
    markerControl.current = point => {
      selectionMarker.visible = !!point;
      if (point) selectionMarker.position.fromArray(point);
      draw();
    };
    poseControl.current = (nextPose, nextTalking) => {
      if (talking && !nextTalking && activeView === 'face') breathStart = performance.now();
      if (pose !== nextPose) poseStarted = performance.now();
      pose = nextPose;
      talking = nextTalking;
      draw();
    };

    const resize = () => {
      const { clientWidth, clientHeight } = container;
      if (!clientWidth || !clientHeight) return;
      camera.aspect = clientWidth / clientHeight;
      const minimumAspect = activeView === 'face' ? .8 : .45;
      const fit = Math.max(1, minimumAspect / camera.aspect);
      camera.fov = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(baseFov / 2)) * fit));
      camera.updateProjectionMatrix();
      const limit = activeView === 'body' ? (software ? .68 : 1.5) : (software ? 1 : 1.75);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, limit));
      renderer.setSize(clientWidth, clientHeight, false);
      draw();
    };
    const sizeObserver = new ResizeObserver(resize);
    sizeObserver.observe(container);

    // Exam zoom: glide toward the clicked spot, hold, then glide back. Any drag or scroll by the
    // student cancels it and leaves the camera where they put it. Skipped for reduced motion.
    let tween = 0;
    let tweening = false;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let home: { position: Vector3; target: Vector3 } | null = null;
    const stopZoom = () => { cancelAnimationFrame(tween); tween = 0; clearTimeout(holdTimer); home = null; };
    const restoreHome = () => {
      if (!home) return;
      const { position, target } = home;
      stopZoom();
      camera.position.copy(position);
      controls.target.copy(target);
      controls.update();
    };
    const glide = (toPosition: Vector3, toTarget: Vector3, ms: number, done?: () => void) => {
      cancelAnimationFrame(tween);
      const fromPosition = camera.position.clone();
      const fromTarget = controls.target.clone();
      const start = performance.now();
      const step = (now: number) => {
        if (disposed) return;
        const k = Math.min(1, (now - start) / ms);
        const eased = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        camera.position.lerpVectors(fromPosition, toPosition, eased);
        controls.target.lerpVectors(fromTarget, toTarget, eased);
        tweening = true;
        controls.update();
        tweening = false;
        if (k < 1) tween = requestAnimationFrame(step);
        else { tween = 0; draw(); done?.(); }
      };
      tween = requestAnimationFrame(step);
    };
    /** Glide back to where the student left the camera, after a pause. */
    const zoomBack = (delay: number) => {
      const back = home;
      if (!back) return;
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => {
        if (home === back) glide(back.position, back.target, 750, () => { home = null; });
      }, delay);
    };
    /** Lean in on a contact. A press stays close until it ends; a click glides back on its own. */
    const zoomTo = (world: Vector3, stay = false) => {
      if (motionPreference?.matches) return;
      cancelAnimationFrame(tween);
      clearTimeout(holdTimer);
      if (!home) home = { position: camera.position.clone(), target: controls.target.clone() };
      const back = home;
      const direction = new Vector3().subVectors(back.position, back.target);
      const distance = Math.max(stay ? .42 : .55, Math.min(direction.length() * (stay ? .3 : .4), 1.1));
      glide(world.clone().add(direction.normalize().multiplyScalar(distance)), world, stay ? 520 : 650, () => {
        if (!stay) zoomBack(1600);
      });
    };
    controls.addEventListener('change', () => {
      if (tweening) return;
      restoreHome();
      hideMarker();
    });
    const changeMotion = () => {
      if (motionPreference?.matches) {
        breathStart = -Infinity;
        restoreHome();
      }
      draw();
    };
    motionPreference?.addEventListener('change', changeMotion);

    cameraControl.current = (nextView, preset) => {
      if (press) endPress('cancelled');
      stopZoom();
      hideMarker();
      activeView = nextView;
      breathStart = nextView === 'face' ? performance.now() : -Infinity;
      ground.visible = nextView === 'body';
      if (nextView === 'body' && model) {
        model.rotation.y = 0;
        model.position.y = 0;
        model.scale.y = 1;
      }
      baseFov = preset.fov_degrees;
      if (nextView === 'body') ensureHands();
      controls.enabled = nextView === 'body';
      canvas.style.touchAction = nextView === 'body' ? 'none' : 'auto';
      controls.minDistance = nextView === 'body' ? .18 : 0;
      camera.position.set(...preset.position);
      controls.target.set(...preset.target);
      controls.cursor.copy(controls.target);
      controls.update();
      resize();
    };

    controls.addEventListener('change', draw);
    const loseContext = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      cancelAnimationFrame(frame);
      frame = 0;
      stopZoom();
      hideMarker();
      setStatus('failed');
    };
    const restoreContext = () => {
      contextLost = false;
      setStatus(modelStatus);
      draw();
    };
    canvas.addEventListener('webglcontextlost', loseContext);
    canvas.addEventListener('webglcontextrestored', restoreContext);

    const ray = new Raycaster();
    const cursor = new Vector2();
    let contact: { id: number; x: number; y: number } | null = null;

    /** The patient surface under a screen point, with its rest position and outward normal in model space. */
    const pick = (clientX: number, clientY: number) => {
      const patient = model;
      const rect = canvas.getBoundingClientRect();
      if (!patient || !rect.width || !rect.height) return null;
      cursor.set(((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
      camera.updateMatrixWorld();
      patient.updateWorldMatrix(true, true);
      ray.setFromCamera(cursor, camera);
      const intersections = ray.intersectObject<Mesh>(patient, true).filter(item => raycastable(item.object, patient));
      const hit = protocol === 1 ? intersections[0] : intersections.find(item => examSurfaces.has(item.object.name));
      // Hair cards occlude the skin behind them. Do not reach through a foreground hairstyle to another region.
      if (protocol === 2 && hit && intersections.some(item => item.object.name === 'Hair' && item.distance < hit.distance - .012)) return null;
      if (!hit?.face || !hit.barycoord) return null;
      const { object: mesh, face, barycoord } = hit;
      // The exam API validates the neutral triangle. Its barycentric coordinates survive a facial morph.
      const rest = Triangle.getInterpolatedAttribute(mesh.geometry.attributes.position, face.a, face.b, face.c, barycoord, new Vector3());
      const normals = mesh.geometry.attributes.normal;
      const normal = normals ? Triangle.getInterpolatedAttribute(normals, face.a, face.b, face.c, barycoord, new Vector3()) : (face as Face).normal.clone();
      const toModel = new Matrix4().copy(patient.matrixWorld).invert();
      normal.transformDirection(mesh.matrixWorld);
      // A garment can be hit from behind; the press always pushes into the surface the student sees.
      if (normal.dot(ray.ray.direction) > 0) normal.negate();
      normal.transformDirection(toModel);
      return { mesh, face, barycoord, world: hit.point.clone(), point: patient.worldToLocal(mesh.localToWorld(rest)), normal };
    };

    /** On a limb, the other fingers close around it: its thickness under the contact and the axis between two joints. */
    const gripFor = (limb: { side: 'left' | 'right'; label: string } | undefined, target: NonNullable<ReturnType<typeof pick>>): Grip | null => {
      const pair = limb && GRIP_REGIONS[limb.label];
      const sideJoints = limb && joints.current?.[limb.side];
      const patient = model;
      if (!pair || !sideJoints || !patient) return null;
      // Toward the trunk: from the joint at the contact to the one above it.
      const above = new Vector3(...sideJoints[pair[0]]);
      const axis = pair[1] === 'up' ? new Vector3(0, 1, 0) : above.sub(new Vector3(...sideJoints[pair[1]])).normalize();
      const inward = target.normal.clone().transformDirection(patient.matrixWorld).negate();
      const probe = new Raycaster(target.world.clone().addScaledVector(inward, .004), inward, .004, .25);
      const across = probe.intersectObject<Mesh>(patient, true)
        .find(item => raycastable(item.object, patient) && (protocol === 1 || examSurfaces.has(item.object.name)));
      const thickness = MathUtils.clamp(across ? across.distance + .004 : .06, .03, .17);
      return { axis, radius: thickness / 2, center: target.point.clone().addScaledVector(target.normal, -thickness / 2) };
    };

    const beginPress = (clientX: number, clientY: number, pointerId: number, pointerType: string) => {
      const handler = pressHandler.current;
      if (!handler || !model || activeView !== 'body' || contextLost || press) return;
      const target = pick(clientX, clientY);
      if (!target) return;
      const accepted = handler.start({ point: target.point.toArray() as [number, number, number], node: target.mesh.name });
      if (!accepted) return;
      // Holding a limb, not turning the patient: the release is the end of the press, not a click.
      contact = null;
      controls.enabled = false;
      try { canvas.setPointerCapture(pointerId); } catch { /* The pointer may already have been released. */ }
      hideMarker();
      const now = performance.now();
      ensureHands();
      press = {
        id: pointerId, pointerType, began: now, last: now, pressure: 0,
        hardware: pressSource.hardware(pointerType) ? pointerPressure : null,
        level: 'light', peak: 'light', point: target.point, normal: target.normal, grip: gripFor(accepted.grip, target),
      };
      pressUniforms.uPressPoint.value.copy(target.point);
      pressUniforms.uPressNormal.value.copy(target.normal);
      if (gaugeLabel) gaugeLabel.textContent = LEVEL_LABEL.light;
      setPressStatus('Pressing. Light pressure');
      zoomTo(target.world, true);
      draw();
    };

    const endPress = (reason: 'released' | 'pulled' | 'cancelled') => {
      const ended = press;
      if (!ended) return;
      press = null;
      controls.enabled = activeView === 'body';
      glove?.hide();
      if (pinLayer.current) pinLayer.current.style.visibility = '';
      pressGauge.hidden = true;
      const now = performance.now();
      settle = { at: now, depth: pressUniforms.uPressDepth.value, blanch: pressUniforms.uPressBlanch.value };
      if (ended.peak !== 'light') {
        pressUniforms.uFlushPoint.value.copy(ended.point);
        pressUniforms.uFlushNormal.value.copy(ended.normal);
        flush = { at: now, amount: Math.min(1, ended.pressure * 1.1) };
      }
      setPressStatus(reason === 'pulled' ? 'The patient pulled away' : '');
      zoomBack(reason === 'pulled' ? 1400 : 900);
      draw();
      pressHandler.current?.end(ended.peak, reason);
    };

    pullAwayControl.current = () => {
      if (!press) return;
      flinch = { at: performance.now(), direction: press.normal.clone() };
      vibrate([30, 40, 60]);
      endPress('pulled');
    };

    const startContact = (event: PointerEvent) => {
      contact = event.isPrimary && event.button === 0
        ? { id: event.pointerId, x: event.clientX, y: event.clientY }
        : null;
      clearTimeout(pressTimer);
      if (!contact || !pressHandler.current || activeView !== 'body' || press) return;
      // Held still for a moment, a click becomes a press.
      pressSource = pressureSource();
      pressSource.observe(event);
      pointerPressure = event.pressure;
      const { clientX, clientY, pointerId, pointerType } = event;
      pressTimer = setTimeout(() => beginPress(clientX, clientY, pointerId, pointerType), HOLD_MS);
    };
    const moveContact = (event: PointerEvent) => {
      if (contact?.id === event.pointerId && Math.hypot(event.clientX - contact.x, event.clientY - contact.y) > 5) {
        contact = null;
        clearTimeout(pressTimer);
      }
      if (contact?.id === event.pointerId || press?.id === event.pointerId) {
        pressSource.observe(event);
        pointerPressure = event.pressure;
      }
      if (press?.id === event.pointerId && pressSource.hardware(event.pointerType)) press.hardware = event.pressure;
    };
    const stopContact = () => { contact = null; clearTimeout(pressTimer); };
    const cancelContact = (event: PointerEvent) => {
      stopContact();
      if (press?.id === event.pointerId) endPress('cancelled');
    };
    const onWheel = () => { stopContact(); if (!press) restoreHome(); };
    const onCameraPointerDown = (event: PointerEvent) => {
      // Keep panning on the secondary mouse button so touch and palpation keep their gestures.
      controls.enablePan = event.pointerType === 'mouse' && event.button === 2;
      if (controls.enablePan && activeView === 'body' && !press) restoreHome();
      if (event.pointerType === 'touch' && !event.isPrimary) {
        stopContact();
        if (!press) restoreHome();
      }
    };
    // A long press on a touch screen would open the browser's menu over the patient.
    const onContextMenu = (event: Event) => {
      stopContact();
      if (pressHandler.current) event.preventDefault();
    };
    // Safari on a Force Touch trackpad: the harder the click, the harder the press.
    const onForceWillBegin = (event: Event) => { if (pressHandler.current) event.preventDefault(); };
    const onForceChanged = (event: Event) => {
      const force = (event as MouseEvent & { webkitForce?: number }).webkitForce;
      if (press && press.pointerType === 'mouse' && typeof force === 'number' && (press.hardware !== null || force > 1.05)) {
        press.hardware = forcePressure(force);
      }
    };
    canvas.addEventListener('wheel', onWheel, { capture: true, passive: true });
    canvas.addEventListener('pointerdown', onCameraPointerDown, true);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('webkitmouseforcewillbegin', onForceWillBegin);
    canvas.addEventListener('webkitmouseforcechanged', onForceChanged);
    const hitBody = (event: PointerEvent) => {
      clearTimeout(pressTimer);
      if (press?.id === event.pointerId) {
        contact = null;
        endPress('released');
        return;
      }
      const start = contact;
      const patient = model;
      const onPatientHit = hitHandler.current;
      contact = null;
      if (!start || start.id !== event.pointerId || !patient || !onPatientHit || activeView !== 'body' || contextLost) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
      const target = pick(event.clientX, event.clientY);
      if (!target) return;
      const { mesh, face, barycoord } = target;
      onPatientHit({ point: target.point.toArray() as [number, number, number], node: mesh.name });

      const vertex = new Vector3();
      const point = new Vector3();
      hideMarker();
      placeMarker = () => {
        point.set(0, 0, 0)
          .addScaledVector(mesh.getVertexPosition(face.a, vertex), barycoord.x)
          .addScaledVector(mesh.getVertexPosition(face.b, vertex), barycoord.y)
          .addScaledVector(mesh.getVertexPosition(face.c, vertex), barycoord.z);
        mesh.localToWorld(point).project(camera);
        contactMarker.style.left = `${50 * (1 + point.x)}%`;
        contactMarker.style.top = `${50 * (1 - point.y)}%`;
        contactMarker.hidden = false;
      };
      markerTimer = setTimeout(hideMarker, 1000);
      zoomTo(target.world);
      draw();
    };

    canvas.addEventListener('pointerdown', startContact);
    canvas.addEventListener('pointermove', moveContact);
    canvas.addEventListener('pointerup', hitBody);
    canvas.addEventListener('pointercancel', cancelContact);
    canvas.addEventListener('pointerleave', stopContact);
    const handleKeyboard = (event: KeyboardEvent) => {
      if (activeView !== 'body') return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-'].includes(event.key)) return;
      restoreHome();
      const offset = new Vector3().subVectors(camera.position, controls.target);
      const orbit = new Spherical().setFromVector3(offset);
      switch (event.key) {
        case 'ArrowLeft': orbit.theta -= .12; break;
        case 'ArrowRight': orbit.theta += .12; break;
        case 'ArrowUp': orbit.phi -= .12; break;
        case 'ArrowDown': orbit.phi += .12; break;
        case '+': case '=': orbit.radius /= 1.12; break;
        case '-': orbit.radius *= 1.12; break;
        default: return;
      }
      event.preventDefault();
      camera.position.copy(controls.target).add(offset.setFromSpherical(orbit.makeSafe()));
      controls.update();
    };
    container.addEventListener('keydown', handleKeyboard);

    const abort = new AbortController();
    const loader = new GLTFLoader();
    fetch(asset.url, { signal: abort.signal })
      .then(response => {
        if (!response.ok) throw new Error(`Patient model failed to load (${response.status})`);
        return response.arrayBuffer();
      })
      .then(buffer => loader.parseAsync(buffer, ''))
      .then(gltf => {
        if (disposed) {
          disposeModel(gltf.scene);
          return;
        }
        model = gltf.scene;
        addPatientFaceMorphs(model);
        model.traverse(object => {
          if (!(object instanceof Mesh) || !object.morphTargetInfluences) return;
          const hasBlink = asset.protocol === 2 || [...blinkTargets].some(name => object.morphTargetDictionary?.[name] !== undefined);
          const dictionary = object.morphTargetDictionary;
          for (const name of morphTargets) {
            const index = dictionary?.[name];
            if (index !== undefined) morphs.push({
              name, weights: object.morphTargetInfluences, index, hasBlink, dictionary,
              poseWeight: object.morphTargetInfluences[index],
            });
          }
        });
        // The skin and clothes give under the student's fingertip.
        const patched = new Set<Material>();
        model.traverse(object => {
          if (!(object instanceof Mesh)) return;
          const body = protocol === 2 ? examSurfaces.has(object.name) : !/hair|eye|lash|brow|teeth|tongue/i.test(object.name);
          if (!body) return;
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
            if (patched.has(material)) continue;
            patched.add(material);
            addPressDeformation(material, pressUniforms, protocol !== 2 || object.name === 'Skin');
          }
        });
        if (activeView === 'face') breathStart = performance.now();
        scene.add(model);
        model.add(selectionMarker);
        markerControl.current?.(selectedPoint.current);
        modelStatus = 'ready';
        if (activeView === 'body') ensureHands();
        if (!contextLost) setStatus('ready');
        draw();
      })
      .catch(() => {
        modelStatus = 'failed';
        if (!disposed) setStatus('failed');
      });

    return () => {
      disposed = true;
      clearTimeout(pressTimer);
      press = null;
      pullAwayControl.current = null;
      glove?.dispose();
      stopZoom();
      hideMarker();
      abort.abort();
      cancelAnimationFrame(frame);
      cameraControl.current = null;
      poseControl.current = null;
      redraw.current = null;
      markerControl.current = null;
      selectionMarker.removeFromParent();
      selectionMarker.geometry.dispose();
      selectionMarker.material.dispose();
      canvas.removeEventListener('wheel', onWheel, true);
      canvas.removeEventListener('pointerdown', onCameraPointerDown, true);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('webkitmouseforcewillbegin', onForceWillBegin);
      canvas.removeEventListener('webkitmouseforcechanged', onForceChanged);
      motionPreference?.removeEventListener('change', changeMotion);
      sizeObserver.disconnect();
      controls.dispose();
      container.removeEventListener('keydown', handleKeyboard);
      canvas.removeEventListener('pointerdown', startContact);
      canvas.removeEventListener('pointermove', moveContact);
      canvas.removeEventListener('pointerup', hitBody);
      canvas.removeEventListener('pointercancel', cancelContact);
      canvas.removeEventListener('pointerleave', stopContact);
      canvas.removeEventListener('webglcontextlost', loseContext);
      canvas.removeEventListener('webglcontextrestored', restoreContext);
      if (model) disposeModel(model);
      ground.geometry.dispose();
      ground.material.dispose();
      groundMap.dispose();
      environment.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [asset.url, protocol]);

  useEffect(() => {
    cameraControl.current?.(view, asset.cameras[view]);
  }, [asset.url, asset.cameras, view]);

  useEffect(() => { markerControl.current?.(selected); }, [selected]);

  const pulled = useRef(pullAway);
  useEffect(() => {
    if (pullAway === pulled.current) return;
    pulled.current = pullAway;
    pullAwayControl.current?.();
  }, [pullAway]);

  useEffect(() => {
    poseControl.current?.(expression, speaking);
  }, [asset.url, expression, speaking]);

  return (
    <div className={`patient-model patient-model--${view}`}>
      <div
        ref={viewport}
        className="patient-model-viewport"
        role={view === 'face' ? 'img' : 'group'}
        aria-label={`3D ${view === 'face' ? 'face' : 'full body'} view of ${name}`}
        aria-description={`Patient expression is ${expression}.${view === 'body' ? ` Right-click and drag to pan. Use arrow keys to rotate and plus or minus to zoom.${onPress ? ' Press and hold on the body to palpate.' : ''}` : ''}`}
        aria-busy={status === 'loading'}
        tabIndex={view === 'body' && status === 'ready' ? 0 : undefined}
      >
        <span ref={marker} className="patient-contact-marker" aria-hidden="true" hidden />
        <div ref={gauge} className="patient-press-gauge" aria-hidden="true" hidden>
          <svg viewBox="0 0 48 48"><circle className="patient-press-track" cx="24" cy="24" r="20" />
            <circle className="patient-press-fill" cx="24" cy="24" r="20" pathLength="100" /></svg>
          <span>Light</span>
        </div>
        <span className="patient-press-status" role="status" aria-live="polite">{pressStatus}</span>
        {pins && pins.length > 0 && <div className="patient-finding-pins" ref={pinLayer}>
          {pins.map(pin => <span key={pin.id} role="img" aria-label={`Finding ${pin.id}: ${pin.label}`} hidden>{pin.id}</span>)}
        </div>}
      </div>
      {status !== 'ready' && (
        <p className="patient-model-message" role="status">
          {status === 'loading' ? 'Loading 3D patient…' : 'The 3D patient could not be displayed in this browser.'}
        </p>
      )}
    </div>
  );
}
