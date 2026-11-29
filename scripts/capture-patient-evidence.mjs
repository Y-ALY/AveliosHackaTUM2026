import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.AVELIOS_WEB_URL || 'http://127.0.0.1:5173';
const output = process.argv[2] || 'docs/verification/after';
const cases = [
  ['nora', 'wrist-fall', 'adult-exam'],
  ['lena', 'ankle-twist', 'lena-exam'],
  ['sam', 'shoulder-overhead', 'sam-exam'],
];
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
await mkdir(output, { recursive: true });
const measurements = [];
try {
  for (const width of [1440, 390]) {
    for (const [patient, caseId, asset] of cases) {
      const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 950 },
        reducedMotion: 'reduce', hasTouch: width === 390 });
      await page.addInitScript(() => {
        const tracked = new WeakSet();
        window.viewerContexts = { allocated: 0, lost: 0 };
        const native = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
          const result = native.call(this, kind, ...args);
          if (kind === 'webgl2' && result && !tracked.has(this)) {
            tracked.add(this);
            window.viewerContexts.allocated++;
            this.addEventListener('webglcontextlost', () => { window.viewerContexts.lost++; });
          }
          return result;
        };
      });
      const assets = [];
      page.on('response', response => {
        const url = new URL(response.url());
        if (url.pathname.endsWith('.glb') && !url.search) assets.push({ url: url.pathname, status: response.status() });
      });
      await page.goto(new URL(`/?role=student&engine=local&patient=${caseId}`, base).href);
      const start = performance.now();
      await page.getByRole('button', { name: 'Accept next patient' }).click();
      const face = page.locator('.patient-model--face .patient-model-viewport');
      await face.and(page.locator('[aria-busy=false]')).waitFor();
      const readyMs = +(performance.now() - start).toFixed(1);
      if (!(await face.getAttribute('aria-label'))?.toLowerCase().includes(patient)) throw new Error('Wrong patient rendered');
      await face.screenshot({ path: `${output}/${patient}-face-${width}.png` });
      await page.locator('.transcript-line.patient').first().waitFor();
      if (width === 1440) await face.screenshot({ path: `${output}/${patient}-close-${width}.png` });
      await page.getByRole('button', { name: 'Examine', exact: true }).click();
      const body = page.locator('.exam-model-panel .patient-model-viewport');
      await body.and(page.locator('[aria-busy=false]')).waitFor();
      await body.screenshot({ path: `${output}/${patient}-front-${width}.png` });
      if (width === 1440) {
        await body.focus();
        for (let step = 0; step < 26; step++) await body.press('ArrowRight');
        await body.evaluate(element => element.blur());
        await body.screenshot({ path: `${output}/${patient}-rear-${width}.png` });
      }
      const orbit = await body.evaluate(element => new Promise(resolve => {
        const frames = [];
        const move = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });
        let previous = performance.now();
        function sample(current) {
          frames.push(current - previous);
          previous = current;
          element.dispatchEvent(move);
          if (frames.length < 30) requestAnimationFrame(sample);
          else {
            const intervals = frames.slice(2).sort((a, b) => a - b);
            resolve({ medianFrameMs: +intervals[14].toFixed(1), p95FrameMs: +intervals[26].toFixed(1) });
          }
        }
        element.dispatchEvent(move);
        requestAnimationFrame(sample);
      }));
      await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
      await page.getByRole('button', { name: 'Finish consultation', exact: true }).click();
      await page.getByRole('button', { name: 'Finish consultation and view report card' }).click();
      await page.locator('main canvas:visible').waitFor({ state: 'detached' });
      await page.waitForFunction(() => window.viewerContexts.allocated === window.viewerContexts.lost);
      const metrics = await page.evaluate(asset => {
        const data = performance.getEntriesByType('resource').filter(entry => entry.name.includes(`${asset}-v2.glb`) && !entry.name.includes('?'));
        return { resources: data.map(({ transferSize, encodedBodySize, duration }) =>
          ({ transferSize, encodedBodySize, durationMs: +duration.toFixed(1) })), contexts: window.viewerContexts };
      }, asset);
      measurements.push({ patient, width, readyMs, ...orbit, ...metrics, requests: assets });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
await writeFile(`${output}/browser-metrics.json`, JSON.stringify(measurements, null, 2) + '\n');
console.log(JSON.stringify(measurements.map(({ patient, width, readyMs, medianFrameMs, contexts }) =>
  ({ patient, width, readyMs, medianFrameMs, contexts })), null, 2));
