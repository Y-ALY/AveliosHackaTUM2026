import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const output = 'docs/verification/expressions';
const base = process.env.AVELIOS_WEB_URL || 'http://127.0.0.1:5173';
const patients = { nora: 'Nora Weber · 29', lena: 'Lena Ortiz · 24', sam: 'Sam Idris · 42' };
const poses = ['neutral', 'guarded', 'open', 'distressed', 'wince', 'jawOpen'];
const browser = await chromium.launch({
  executablePath: process.env.PW_EXECUTABLE, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  await mkdir(output, { recursive: true });
  for (const [patient, label] of Object.entries(patients)) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      // Observe the Talk renderer and camera through Three's devtools event in this browser only.
      window.__THREE_DEVTOOLS__ = new EventTarget();
      window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
        if (detail.isScene) detail.onAfterRender = (renderer, scene, camera) => {
          if (scene.getObjectByName('Skin')) window.portrait = { renderer, scene, camera };
        };
      });
    });
    await page.goto(new URL('/?engine=local', base).href);
    if (patient !== 'nora') {
      await page.getByRole('button', { name: 'Choose another patient' }).click();
      const drawer = page.getByRole('dialog', { name: 'Patients' });
      await drawer.getByRole('radio', { name: label, exact: true }).check();
      await drawer.getByRole('button', { name: 'Close Patients' }).click();
    }
    await page.getByRole('button', { name: 'Begin consultation' }).click();
    await page.waitForFunction(() => window.portrait);
    for (const pose of poses) {
      const image = await page.evaluate(pose => {
        const { renderer, scene, camera } = window.portrait;
        if (pose !== 'neutral' && !(pose in scene.getObjectByName('Skin').morphTargetDictionary)) {
          throw Error('Missing skin target ' + pose);
        }
        scene.traverse(mesh => {
          if (!mesh.morphTargetInfluences) return;
          mesh.morphTargetInfluences.fill(0);
          const index = mesh.morphTargetDictionary[pose];
          if (index !== undefined) mesh.morphTargetInfluences[index] = 1;
        });
        renderer.setSize(600, 600, false);
        renderer.setClearColor(0xe5e9e6, 1);
        camera.aspect = 1;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL('image/png').split(',')[1];
      }, pose);
      await writeFile(`${output}/${patient}-${pose}.png`, Buffer.from(image, 'base64'));
    }
    console.log(`Captured ${patient} at the Talk camera`);
    await page.close();
  }
} finally {
  await browser.close();
}
