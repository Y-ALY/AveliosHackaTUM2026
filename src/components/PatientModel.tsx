import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { caseRequest, type Asset, type CaseSummary } from '../encounter/api';

export default function PatientModel({ asset, onHit, disabled = false }: { asset: CaseSummary['asset']; onHit?: (point: number[], node: string) => void; disabled?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const callback = useRef(onHit); callback.current = onHit;
  const blocked = useRef(disabled); blocked.current = disabled;
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const container = host.current!;
    let disposed = false;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
    catch { setError('3D rendering is unavailable. Enable browser hardware acceleration.'); setLoading(false); return; }
    setError(''); setLoading(true);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    container.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, .01, 100);
    camera.position.set(0, 1, 3);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, .875, 0); controls.enableDamping = true; controls.minDistance = .35; controls.maxDistance = 5;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x65756a, 2.5));
    const light = new THREE.DirectionalLight(0xffffff, 3); light.position.set(2, 3, 4); scene.add(light);
    let model: THREE.Group | undefined;
    const disposeModel = (root: THREE.Object3D) => root.traverse(obj => { if (obj instanceof THREE.Mesh) { obj.geometry.dispose(); for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) mat.dispose(); } });
    const resize = () => { const { width, height } = container.getBoundingClientRect(); if (!width || !height) return; renderer.setSize(width, height); camera.aspect = width / height; camera.updateProjectionMatrix(); };
    const observer = new ResizeObserver(resize); observer.observe(container); resize();
    void caseRequest<{ assets: Asset[] }>('/assets/manifest.json').then(async manifest => {
      const entry = manifest.assets.find(item => item.id === asset.id && item.version === asset.version);
      if (!entry) throw new Error('Patient model version not found.');
      const gltf = await new GLTFLoader().loadAsync(`/case-api${entry.url}`);
      if (disposed) { disposeModel(gltf.scene); return; }
      model = gltf.scene; scene.add(model);
      const preset = entry.cameras.body;
      camera.position.fromArray(preset.position); controls.target.fromArray(preset.target); camera.fov = preset.fov_degrees;
      camera.updateProjectionMatrix(); controls.update(); setLoading(false);
    }).catch(e => { if (!disposed) { setError(e.message); setLoading(false); } });
    const raycaster = new THREE.Raycaster();
    let down = { x: 0, y: 0 };
    const pointerDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const pointerUp = (e: PointerEvent) => {
      if (blocked.current || !model || !callback.current || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1), camera);
      model.updateWorldMatrix(true, true);
      const hit = raycaster.intersectObject(model, true).find(item => item.object instanceof THREE.Mesh && item.object.visible);
      if (hit) callback.current(model.worldToLocal(hit.point.clone()).toArray(), hit.object.name);
    };
    renderer.domElement.addEventListener('pointerdown', pointerDown); renderer.domElement.addEventListener('pointerup', pointerUp);
    renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
    return () => { disposed = true; observer.disconnect(); renderer.setAnimationLoop(null); controls.dispose(); if (model) disposeModel(model); renderer.dispose(); renderer.domElement.remove(); };
  }, [asset.id, asset.version]);
  return <div className="model-container" ref={host} aria-label="Patient 3D model. Drag to rotate, scroll to zoom, click to examine.">{loading && <span className="model-message">Loading patient…</span>}{error && <span className="model-message" role="alert">{error}</span>}</div>;
}
