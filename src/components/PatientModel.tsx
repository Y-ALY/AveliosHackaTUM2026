import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  DirectionalLight, HemisphereLight, MathUtils, Mesh, PerspectiveCamera,
  Raycaster, Scene, Spherical, Triangle, Vector2, Vector3, WebGLRenderer,
  type Material, type Object3D,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PatientAsset, PatientCamera } from '../patientAssets';
import './PatientModel.css';

type View = 'face' | 'body';
type LoadStatus = 'loading' | 'ready' | 'failed';
export type PatientExpression = 'neutral' | 'guarded' | 'open' | 'distressed' | 'wince';
const morphTargets = ['guarded', 'open', 'distressed', 'wince', 'jawOpen', 'blink'] as const;
const BREATH_MS = 3800;

export interface PatientModelHit {
  point: [number, number, number];
  node: string;
}

interface PatientModelProps {
  asset: Pick<PatientAsset, 'url' | 'cameras'>;
  view: View;
  name: string;
  expression?: PatientExpression;
  speaking?: boolean;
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
  // These GLBs use base colors without textures.
  for (const material of materials) material.dispose();
}

function raycastable(object: Object3D, root: Object3D) {
  if (!(object instanceof Mesh) || !object.name) return false;
  for (let parent: Object3D | null = object; parent; parent = parent.parent) {
    if (!parent.visible) return false;
    if (parent === root) return true;
  }
  return false;
}

export default function PatientModel({ asset, view, name, expression = 'neutral', speaking = false, onHit, pins }: PatientModelProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const cameraControl = useRef<((view: View, preset: PatientCamera) => void) | null>(null);
  const poseControl = useRef<((pose: PatientExpression, talking: boolean) => void) | null>(null);
  const hitHandler = useRef(onHit);
  const pinLayer = useRef<HTMLDivElement>(null);
  const findingPins = useRef(pins);
  const redraw = useRef<(() => void) | null>(null);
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

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const canvas = renderer.domElement;
    canvas.setAttribute('aria-hidden', 'true');
    container.append(canvas);

    const scene = new Scene();
    const camera = new PerspectiveCamera(40, 1, .025, 20);
    const key = new DirectionalLight(0xffeadc, 2.05);
    key.position.set(-2, 4, 4);
    const fill = new DirectionalLight(0xf0f7ff, .65);
    fill.position.set(3, 2, -2);
    scene.add(new HemisphereLight(0xffffff, 0xa0ad98, 1.9), key, fill);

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
      poseWeight: number;
    }[] = [];
    let pose: PatientExpression = 'neutral';
    let talking = false;
    let breathStart = -Infinity;
    let lastFrame = 0;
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
        const phase = Math.max(0, (now - breathStart) / BREATH_MS);
        const breathing = !!model && activeView === 'face' && !reduced && phase < 1;
        const blinkPhase = MathUtils.clamp((now - breathStart - 1600) / 220, 0, 1);
        const blink = breathing ? (1 - Math.cos(2 * Math.PI * blinkPhase)) / 2 : 0;
        if (model) {
          const breath = breathing ? (1 - Math.cos(phase * 2 * Math.PI)) / 2 : 0;
          model.scale.y = 1 + .0025 * breath;
          model.rotation.y = .035 * breath;
        }
        let moving = breathing;
        const step = reduced ? 1 : MathUtils.clamp(now - lastFrame, 0, 50) / 180;
        const jaw = reduced ? .4 : .45 + .30 * Math.sin(now * .017) + .15 * Math.sin(now * .031);
        lastFrame = now;
        for (const morph of morphs) {
          const { name, weights, index } = morph;
          if (name === 'jawOpen') {
            weights[index] = talking ? jaw : 0;
            moving ||= talking && !reduced;
          } else if (name === 'blink') {
            weights[index] = blink;
          } else {
            const target = name === pose ? 1 : 0;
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
    poseControl.current = (nextPose, nextTalking) => {
      if (talking && !nextTalking && activeView === 'face') breathStart = performance.now();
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
      const hit = ray.intersectObject<Mesh>(patient, true).find(item => raycastable(item.object, patient));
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
        model.traverse(object => {
          if (!(object instanceof Mesh) || !object.morphTargetInfluences) return;
          const hasBlink = object.morphTargetDictionary?.blink !== undefined;
          for (const name of morphTargets) {
            const index = object.morphTargetDictionary?.[name];
            if (index !== undefined) morphs.push({
              name, weights: object.morphTargetInfluences, index, hasBlink,
              poseWeight: object.morphTargetInfluences[index],
            });
          }
        });
        if (activeView === 'face') breathStart = performance.now();
        scene.add(model);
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
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [asset.url]);

  useEffect(() => {
    cameraControl.current?.(view, asset.cameras[view]);
  }, [asset.url, asset.cameras, view]);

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
