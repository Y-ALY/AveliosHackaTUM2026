import { useEffect, useRef, useState } from 'react';
import {
  DirectionalLight, HemisphereLight, MathUtils, Mesh, PerspectiveCamera,
  Raycaster, Scene, Spherical, Vector2, Vector3, WebGLRenderer,
  type Material, type Object3D,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PatientAsset, PatientCamera } from '../patientAssets';
import './PatientModel.css';

type View = 'face' | 'body';
type LoadStatus = 'loading' | 'ready' | 'failed';

export interface PatientModelHit {
  point: [number, number, number];
  node: string;
}

interface PatientModelProps {
  asset: Pick<PatientAsset, 'url' | 'cameras'>;
  view: View;
  name: string;
  onHit?: (hit: PatientModelHit) => void;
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

export default function PatientModel({ asset, view, name, onHit }: PatientModelProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const cameraControl = useRef<((view: View, preset: PatientCamera) => void) | null>(null);
  const hitHandler = useRef(onHit);
  const [status, setStatus] = useState<LoadStatus>('loading');

  useEffect(() => { hitHandler.current = onHit; }, [onHit]);

  useEffect(() => {
    const container = viewport.current;
    if (!container) return;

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

    const draw = () => {
      if (frame || disposed || contextLost) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (container.clientWidth && container.clientHeight) renderer.render(scene, camera);
      });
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
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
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
        else { tween = 0; done?.(); }
      };
      tween = requestAnimationFrame(step);
    };
    const zoomTo = (world: Vector3) => {
      if (reducedMotion) return;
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
    controls.addEventListener('change', () => { if (!tweening && (tween || home)) stopZoom(); });

    cameraControl.current = (nextView, preset) => {
      stopZoom();
      activeView = nextView;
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
      if (!start || start.id !== event.pointerId || !patient || !onPatientHit || activeView !== 'body') return;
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
      const hit = ray.intersectObject(patient, true).find(item => raycastable(item.object, patient));
      if (!hit) return;
      const world = hit.point.clone();
      onPatientHit({ point: patient.worldToLocal(hit.point).toArray(), node: hit.object.name });
      zoomTo(world);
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
      abort.abort();
      cancelAnimationFrame(frame);
      cameraControl.current = null;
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

  return (
    <div className={`patient-model patient-model--${view}`}>
      <div
        ref={viewport}
        className="patient-model-viewport"
        role={view === 'face' ? 'img' : 'group'}
        aria-label={`3D ${view === 'face' ? 'face' : 'full body'} view of ${name}`}
        aria-description={view === 'body' ? 'Use arrow keys to rotate and plus or minus to zoom.' : undefined}
        aria-busy={status === 'loading'}
        tabIndex={view === 'body' && status === 'ready' ? 0 : undefined}
      />
      {status !== 'ready' && (
        <p className="patient-model-message" role="status">
          {status === 'loading' ? 'Loading 3D patient…' : 'The 3D patient could not be displayed in this browser.'}
        </p>
      )}
    </div>
  );
}
