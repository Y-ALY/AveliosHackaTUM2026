import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ACESFilmicToneMapping, CanvasTexture, DirectionalLight, HemisphereLight, MathUtils, Mesh, MeshBasicMaterial,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, Raycaster, Scene, SphereGeometry, Spherical, Texture, Triangle,
  Vector2, Vector3, WebGLRenderer, type Material, type Object3D,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PatientAsset, PatientCamera } from '../patientAssets';
import type { PatientAffect } from '../../shared/patient-affect.js';
import { addPatientFaceMorphs } from '../encounter/patientFaceMorphs.js';
import './PatientModel.css';
import { speechLevel } from '../voice/speechLevel';

type View = 'face' | 'body';
type LoadStatus = 'loading' | 'ready' | 'failed';
export type PatientExpression = PatientAffect;
const speechMorphs = ['jawOpen', 'lipRound', 'lipSpread', 'lipClose'] as const;
const morphTargets = ['guarded', 'open', 'distressed', 'wince', 'annoyed', ...speechMorphs, 'blink', 'blink_left', 'blink_right'] as const;
const speechChannels = new Map<string, number>(speechMorphs.map((name, index) => [name, index]));
const mouthAtRest = [0, 0, 0, 0];
const speakingWithoutTrack = [.12, 0, .07, 0];
const expressions: Record<PatientExpression, Partial<Record<typeof morphTargets[number], number>>> = {
  neutral: {}, guarded: { guarded: 1 }, open: { open: 1 }, wince: { wince: 1 },
  distressed: { distressed: .75, wince: .26 },
  annoyed: { guarded: .92, wince: .38 },
};
const blinkTargets = new Set<string>(['blink', 'blink_left', 'blink_right']);
const BREATH_MS = 3800;

export interface PatientModelHit {
  point: [number, number, number];
  node: string;
}

interface PatientModelProps {
  asset: Pick<PatientAsset, 'url' | 'cameras'> & Partial<Pick<PatientAsset, 'protocol'>>;
  view: View;
  name: string;
  expression?: PatientExpression;
  speaking?: boolean;
  mouthPose?: () => readonly number[];
  /** A persistent marker in model space, e.g. the spot selected for the next question. */
  marker?: [number, number, number];
  onHit?: (hit: PatientModelHit) => void;
  pins?: { id: string; label: string; point: [number, number, number] }[];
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
    if (!parent.visible) return false;
    if (parent === root) return true;
  }
  return false;
}

export default function PatientModel({ asset, view, name, expression = 'neutral', speaking = false, mouthPose, marker: selected, onHit, pins }: PatientModelProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const cameraControl = useRef<((view: View, preset: PatientCamera) => void) | null>(null);
  const poseControl = useRef<((pose: PatientExpression, talking: boolean) => void) | null>(null);
  const hitHandler = useRef(onHit);
  const pinLayer = useRef<HTMLDivElement>(null);
  const findingPins = useRef(pins);
  const redraw = useRef<(() => void) | null>(null);
  const markerControl = useRef<((point: PatientModelHit['point'] | undefined) => void) | null>(null);
  const selectedPoint = useRef(selected);
  selectedPoint.current = selected;
  const speechPose = useRef(mouthPose);
  speechPose.current = mouthPose;
  const protocol = asset.protocol ?? 1;
  const [status, setStatus] = useState<LoadStatus>('loading');

  useLayoutEffect(() => {
    findingPins.current = pins;
    if (pins?.length) redraw.current?.();
  }, [pins]);

  useEffect(() => { hitHandler.current = onHit; }, [onHit]);

  useEffect(() => {
    const container = viewport.current;
    const contactMarker = marker.current;
    if (!container || !contactMarker) return;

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
    controls.zoomToCursor = true;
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
      hasAnnoyed: boolean;
      poseWeight: number;
    }[] = [];
    let pose: PatientExpression = 'neutral';
    let poseStarted = -Infinity;
    let headTilt = 0;
    let headTurn = 0;
    let talking = false;
    const speechWeights = [...mouthAtRest];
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
          const nod = idle && pose === 'open' && age < 730 ? Math.sin(Math.PI * age / 730) : 0;
          const settle = Math.min(1, (now - lastFrame) / 250);
          headTilt = idle ? MathUtils.lerp(headTilt, pose === 'annoyed' ? -.055 : pose === 'guarded' ? -.023 : 0, settle) : 0;
          headTurn = idle ? MathUtils.lerp(headTurn, pose === 'annoyed' ? .11 : 0, settle) : 0;
          model.scale.y = 1 + .0025 * breath;
          model.rotation.y = idle ? headTurn + .035 * breath + Math.sin(now / 1700) * .022 : 0;
          model.rotation.z = headTilt - .030 * flinch;
          model.rotation.x = .026 * nod;
          model.position.y = idle ? .0011 * breath : 0;
        }
        let moving = idle;
        const elapsed = MathUtils.clamp(now - lastFrame, 0, 65);
        const step = reduced ? 1 : elapsed / 180;
        // Use phoneme-timed poses when available (local voice); cloud and scripted speech use its measured loudness.
        const level = talking && !reduced ? speechLevel() : undefined;
        if (level !== undefined) jawLevel += (.85 * level - jawLevel) * (.85 * level > jawLevel ? .6 : .3);
        else jawLevel = 0;
        const measuredPose = level === undefined ? undefined : [Math.max(.12, .85 * jawLevel), 0, .07, 0];
        const mouth = talking && !reduced ? speechPose.current?.() ?? measuredPose ?? speakingWithoutTrack : mouthAtRest;
        const transition = 1 - Math.exp(-elapsed / 27);
        for (let channel = 0; channel < speechWeights.length; channel++) {
          const target = mouth[channel];
          const weight = speechWeights[channel];
          speechWeights[channel] = reduced || Math.abs(target - weight) < .005
            ? target : MathUtils.lerp(weight, target, transition);
          moving ||= !reduced && (talking || speechWeights[channel] !== target);
        }
        lastFrame = now;
        for (const morph of morphs) {
          const { name, weights, index } = morph;
          const speechChannel = speechChannels.get(name);
          if (speechChannel !== undefined) {
            const weight = speechWeights[speechChannel];
            weights[index] = speechChannel === 0 ? weight * (1 - .78 * speechWeights[3]) : weight;
          } else if (blinkTargets.has(name)) {
            weights[index] = blink;
          } else {
            const target = pose === 'annoyed' && morph.hasAnnoyed ? Number(name === 'annoyed') : expressions[pose][name] ?? 0;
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
    const zoomTo = (world: Vector3) => {
      if (motionPreference?.matches) return;
      cancelAnimationFrame(tween);
      clearTimeout(holdTimer);
      if (!home) home = { position: camera.position.clone(), target: controls.target.clone() };
      const back = home;
      const direction = new Vector3().subVectors(back.position, back.target);
      const distance = Math.max(.55, Math.min(direction.length() * .4, 1.1));
      glide(world.clone().add(direction.normalize().multiplyScalar(distance)), world, 650, () => {
        holdTimer = setTimeout(() => { if (home === back) { home = null; glide(back.position, back.target, 750); } }, 1600);
      });
    };
    controls.addEventListener('change', () => {
      if (tweening) return;
      if (tween || home) stopZoom();
      hideMarker();
    });
    const changeMotion = () => {
      if (motionPreference?.matches) {
        breathStart = -Infinity;
        stopZoom();
      }
      draw();
    };
    motionPreference?.addEventListener('change', changeMotion);

    cameraControl.current = (nextView, preset) => {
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
    const startContact = (event: PointerEvent) => {
      contact = event.isPrimary && event.button === 0
        ? { id: event.pointerId, x: event.clientX, y: event.clientY }
        : null;
    };
    const moveContact = (event: PointerEvent) => {
      if (contact?.id === event.pointerId && Math.hypot(event.clientX - contact.x, event.clientY - contact.y) > 5) {
        contact = null;
      }
    };
    const stopContact = () => { contact = null; };
    canvas.addEventListener('wheel', stopContact, { passive: true });
    canvas.addEventListener('contextmenu', stopContact);
    const hitBody = (event: PointerEvent) => {
      const start = contact;
      const patient = model;
      const onPatientHit = hitHandler.current;
      contact = null;
      if (!start || start.id !== event.pointerId || !patient || !onPatientHit || activeView !== 'body' || contextLost) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      cursor.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((event.clientY - rect.top) / rect.height) * 2,
      );
      camera.updateMatrixWorld();
      patient.updateWorldMatrix(true, true);
      ray.setFromCamera(cursor, camera);
      const intersections = ray.intersectObject<Mesh>(patient, true).filter(item => raycastable(item.object, patient));
      const hit = protocol === 1 ? intersections[0] : intersections.find(item => examSurfaces.has(item.object.name));
      // Hair cards occlude the skin behind them. Do not reach through a foreground hairstyle to another region.
      if (protocol === 2 && hit && intersections.some(item => item.object.name === 'Hair' && item.distance < hit.distance - .012)) return;
      if (!hit?.face || !hit.barycoord) return;
      const { object: mesh, face, barycoord } = hit;
      // The exam API validates the neutral triangle. Its barycentric coordinates survive a facial morph.
      const rest = Triangle.getInterpolatedAttribute(mesh.geometry.attributes.position, face.a, face.b, face.c, barycoord, new Vector3());
      onPatientHit({ point: patient.worldToLocal(mesh.localToWorld(rest)).toArray(), node: mesh.name });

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
      zoomTo(hit.point);
      draw();
    };

    canvas.addEventListener('pointerdown', startContact);
    canvas.addEventListener('pointermove', moveContact);
    canvas.addEventListener('pointerup', hitBody);
    canvas.addEventListener('pointercancel', stopContact);
    canvas.addEventListener('pointerleave', stopContact);
    const handleKeyboard = (event: KeyboardEvent) => {
      if (activeView !== 'body') return;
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
          const hasAnnoyed = object.morphTargetDictionary?.annoyed !== undefined;
          for (const name of morphTargets) {
            const index = object.morphTargetDictionary?.[name];
            if (index !== undefined) morphs.push({
              name, weights: object.morphTargetInfluences, index, hasBlink, hasAnnoyed,
              poseWeight: object.morphTargetInfluences[index],
            });
          }
        });
        if (activeView === 'face') breathStart = performance.now();
        scene.add(model);
        model.add(selectionMarker);
        markerControl.current?.(selectedPoint.current);
        modelStatus = 'ready';
        if (!contextLost) setStatus('ready');
        draw();
      })
      .catch(() => {
        modelStatus = 'failed';
        if (!disposed) setStatus('failed');
      });

    return () => {
      disposed = true;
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
      canvas.removeEventListener('wheel', stopContact);
      canvas.removeEventListener('contextmenu', stopContact);
      motionPreference?.removeEventListener('change', changeMotion);
      sizeObserver.disconnect();
      controls.dispose();
      container.removeEventListener('keydown', handleKeyboard);
      canvas.removeEventListener('pointerdown', startContact);
      canvas.removeEventListener('pointermove', moveContact);
      canvas.removeEventListener('pointerup', hitBody);
      canvas.removeEventListener('pointercancel', stopContact);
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
        aria-description={`Patient expression is ${expression}.${view === 'body' ? ' Use arrow keys to rotate and plus or minus to zoom.' : ''}`}
        aria-busy={status === 'loading'}
        tabIndex={view === 'body' && status === 'ready' ? 0 : undefined}
      >
        <span ref={marker} className="patient-contact-marker" aria-hidden="true" hidden />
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
