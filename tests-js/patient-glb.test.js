import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { addPatientFaceMorphs } from '../src/encounter/patientFaceMorphs.js';

const root = new URL('../', import.meta.url);
const cases = ['wrist-fall', 'ankle-twist', 'shoulder-overhead'];

for (const id of cases) {
  test(`${id} textured model gains facial motion without moving calibrated body vertices`, async () => {
    const map = JSON.parse(await readFile(new URL(`backend/landmarks/${id}-v2.json`, root)));
    const file = await readFile(new URL(`assets/${map.asset.id}-v2.glb`, root));
    const loader = new GLTFLoader();
    loader.register(() => ({ name: 'noTextures', loadTexture: () => Promise.resolve(null) }));
    const { scene } = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '');
    const skin = scene.getObjectByName('Skin');
    const initialCount = skin.geometry.attributes.position.count;
    const triangleCount = skin.geometry.index.count;
    addPatientFaceMorphs(scene);
    const positions = skin.geometry.attributes.position;
    assert.equal(positions.count, initialCount + 13, 'the lips have separate vertices along the seam');
    assert.equal(skin.geometry.index.count, triangleCount);
    const seam = new Vector3().fromBufferAttribute(positions, initialCount + 6);
    assert.equal(seam.y, positions.getY(474), 'the split is on the textured lip contact line');
    const ray = new Raycaster(new Vector3(seam.x, seam.y - .004, seam.z + .08), new Vector3(0, 0, -1));
    scene.updateMatrixWorld(true);
    const closed = ray.intersectObject(skin)[0];
    skin.morphTargetInfluences[skin.morphTargetDictionary.jawOpen] = .77;
    const open = ray.intersectObject(skin)[0];
    assert.ok(closed && (!open || closed.point.z - open.point.z > .002), 'the spoken vowel reveals the recessed mouth interior');
    skin.morphTargetInfluences[skin.morphTargetDictionary.jawOpen] = 0;
    for (const name of ['annoyed', 'guarded', 'open', 'distressed', 'wince', 'jawOpen', 'lipRound', 'lipSpread', 'lipClose']) {
      const index = skin.morphTargetDictionary[name];
      const delta = skin.geometry.morphAttributes.position[index];
      assert.equal(skin.morphTargetInfluences[index], 0);
      assert.ok(delta.array.some(value => Math.abs(value) > .002), `${name} visibly changes the face`);
      for (let vertex = 0; vertex < positions.count; vertex++) {
        if (positions.getY(vertex) < 1.35) assert.ok(Math.hypot(delta.getX(vertex), delta.getY(vertex), delta.getZ(vertex)) < 1e-10);
      }
    }
  });

  test(`${id} loads expressive geometry and all calibrated contact surfaces in Three.js`, async () => {
    const map = JSON.parse(await readFile(new URL(`backend/landmarks/${id}-v1.json`, root)));
    const file = await readFile(new URL(`assets/${map.asset.id}-v${map.asset.version}.glb`, root));
    const { scene } = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '');
    const poses = new Set();
    scene.traverse(mesh => {
      for (const [pose, index] of Object.entries(mesh.morphTargetDictionary ?? {})) {
        assert.equal(mesh.morphTargetInfluences[index], 0, `${mesh.name} starts in neutral`);
        const offset = mesh.geometry.morphAttributes.position[index];
        if (offset.array.some(value => Math.abs(value) > 0.001)) poses.add(pose);
        if (pose === 'wince' || pose === 'jawOpen') mesh.morphTargetInfluences[index] = 1;
      }
    });
    for (const name of ['guarded', 'open', 'distressed', 'wince', 'jawOpen', 'blink']) {
      assert.ok(poses.has(name), `${name} moves visible geometry`);
    }
    scene.updateMatrixWorld(true);
    for (const { node, center } of map.regions) {
      const point = new Vector3(...center);
      const reachable = [-1, 1].some(side => {
        const ray = new Raycaster(new Vector3(point.x, point.y, side), new Vector3(0, 0, -side));
        const hit = ray.intersectObject(scene)[0];
        return hit?.object.name === node && hit.point.distanceTo(point) <= 0.002;
      });
      assert.ok(reachable, `${node} at ${center} is reachable within the API tolerance`);
    }
  });
}
