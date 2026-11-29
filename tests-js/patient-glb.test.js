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
    const positions = skin.geometry.attributes.position;
    const indices = skin.geometry.index;
    const nodes = [];
    const authoredJaws = [];
    scene.traverse(node => {
      nodes.push(node);
      const index = node.morphTargetDictionary?.jawOpen;
      if (index !== undefined) authoredJaws.push([node, index, node.geometry.morphAttributes.position[index]]);
    });
    assert.ok(authoredJaws.some(([node]) => node === skin), 'the model ships a speaking jaw');
    addPatientFaceMorphs(scene);
    assert.equal(skin.geometry.attributes.position, positions);
    assert.equal(skin.geometry.index, indices);
    let count = 0;
    scene.traverse(() => { count++; });
    assert.equal(count, nodes.length, 'the face does not gain a separate mouth mesh');
    for (const [node, index, target] of authoredJaws) {
      assert.equal(node.morphTargetDictionary.jawOpen, index);
      assert.equal(node.geometry.morphAttributes.position[index], target);
    }
    for (const name of ['annoyed', 'guarded', 'withdrawn', 'open', 'relaxed', 'distressed', 'wince', 'jawOpen']) {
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
