import { useEffect, useRef, useState } from 'react';
import {
  ACESFilmicToneMapping, CanvasTexture, DirectionalLight, HemisphereLight, MathUtils, Mesh, PerspectiveCamera, PlaneGeometry, PMREMGenerator,
  Raycaster, Scene, Spherical, Vector2, Vector3, WebGLRenderer, SphereGeometry, MeshBasicMaterial, Texture,
  type Material, type Object3D,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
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
  asset: Pick<PatientAsset, 'url' | 'cameras' | 'protocol'>;
  view: View;
  name: string;
  speaking?: boolean;
  marker?: [number, number, number];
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

export default function PatientModel({ asset, view, name, onHit, marker, speaking = false }: PatientModelProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const cameraControl = useRef<((view: View, preset: PatientCamera) => void) | null>(null);
  const markerControl = useRef<((point: PatientModelHit['point'] | undefined) => void) | null>(null);
  const currentMarker = useRef(marker);
  currentMarker.current = marker;
  const hitHandler = useRef(onHit);
  const speakingRef = useRef(speaking);
  speakingRef.current = speaking;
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

    const context = renderer.getContext();
    const info = context.getExtension('WEBGL_debug_renderer_info');
    const rendererName = info ? context.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
    const software = /swiftshader|llvmpipe|software/i.test(rendererName);
    renderer.transmissionResolutionScale = .4;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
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
    let lastFrame = 0;
    let blinkAt = performance.now() + 2500;
    const faceMeshes: Mesh[] = [];

    const draw = () => {
      if (frame || disposed || contextLost) return;
      frame = requestAnimationFrame(now => {
        frame = 0;
        const moving = activeView === 'face' && faceMeshes.length > 0 && !reduced.matches;
        if (moving && now - lastFrame < (software ? 65 : 32)) {
          draw();
          return;
        }
        lastFrame = now;
        if (moving && now > blinkAt + 190) blinkAt = now + 3400 + Math.random() * 2400;
        const close = moving && now > blinkAt ? Math.sin(Math.PI * Math.min((now - blinkAt) / 190, 1)) : 0;
        for (const mesh of faceMeshes) {
          for (const name of ['blink_left', 'blink_right']) {
            const index = mesh.morphTargetDictionary?.[name];
            if (index !== undefined && mesh.morphTargetInfluences) mesh.morphTargetInfluences[index] = close;
          }
        }
        if (model) {
          model.rotation.y = moving ? Math.sin(now / 1700) * .022 : 0;
          model.position.y = moving ? Math.sin(now / 560) * .0017 * (speakingRef.current ? 1.8 : 1) : 0;
        }
        if (container.clientWidth && container.clientHeight) renderer.render(scene, camera);
        if (moving) draw();
      });
    };

    const cursorMarker = new Mesh(new SphereGeometry(.009, 16, 12), new MeshBasicMaterial({ color: 0x59e5df }));
    cursorMarker.visible = false;
    markerControl.current = point => {
      cursorMarker.visible = !!point;
      if (point) cursorMarker.position.fromArray(point);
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
        else { tween = 0; done?.(); }
      };
      tween = requestAnimationFrame(step);
    };
    const zoomTo = (world: Vector3) => {
      if (reduced.matches) return;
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
      ground.visible = nextView === 'body';
      if (nextView === 'body' && model) {
        model.rotation.y = 0;
        model.position.y = 0;
        for (const face of faceMeshes) face.morphTargetInfluences?.fill(0);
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
    reduced.addEventListener('change', draw);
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
    canvas.addEventListener('wheel', stopContact, { passive: true });
    canvas.addEventListener('contextmenu', stopContact);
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
      const intersections = ray.intersectObject(patient, true).filter(item => raycastable(item.object, patient));
      const hit = asset.protocol === 1 ? intersections[0] : intersections.find(item => examSurfaces.has(item.object.name));
      // Hair cards occlude the skin behind them. Avoid reaching through a foreground hairstyle to another region.
      if (asset.protocol === 2 && hit && intersections.some(item => item.object.name === 'Hair' && item.distance < hit.distance - .012)) return;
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
        model.traverse(object => {
          if (object instanceof Mesh && object.morphTargetDictionary?.blink_left !== undefined) faceMeshes.push(object);
        });
        scene.add(model);
        model.add(cursorMarker);
        markerControl.current?.(currentMarker.current);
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
      markerControl.current = null;
      cursorMarker.removeFromParent();
      cursorMarker.geometry.dispose();
      cursorMarker.material.dispose();
      sizeObserver.disconnect();
      controls.dispose();
      reduced.removeEventListener('change', draw);
      container.removeEventListener('keydown', handleKeyboard);
      canvas.removeEventListener('wheel', stopContact);
      canvas.removeEventListener('contextmenu', stopContact);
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
  }, [asset.url, asset.protocol]);

  useEffect(() => {
    cameraControl.current?.(view, asset.cameras[view]);
  }, [asset.url, asset.cameras, view]);

  useEffect(() => { markerControl.current?.(marker); }, [marker]);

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
