// Exports every screen of the design board at its real size (1440 x 810) as
// one multi-page PDF (for Figma import: editable text and vectors) and one PNG per screen.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const [url, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const names = ['00-entry', '01-talk', '01b-talk-notes-open', '02-examine', '03-plan', '04-debrief'];

const browser = await chromium.launch({ executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
await page.goto(url); await page.waitForTimeout(1500);

// Keep only the product screens (skip the type-scale specimen) and size each to exactly 1440 x 810.
const count = await page.evaluate(() => {
  const frames = [...document.querySelectorAll('.v')].filter(v => !v.closest('.section')?.querySelector('h3')?.textContent.includes('字号'));
  const holder = document.createElement('div');
  holder.id = 'export';
  // Keep the board's styles and icon symbols, then show only the frames.
  document.querySelectorAll('body style').forEach(st => document.head.appendChild(st));
  document.querySelectorAll('svg').forEach(svg => { if (svg.querySelector('symbol')) holder.appendChild(svg); });
  frames.forEach(v => { v.style.width = '1440px'; v.style.borderRadius = '0'; v.style.border = '0'; holder.appendChild(v); });
  [...document.body.children].forEach(el => { if (el.tagName !== 'SCRIPT') el.style.display = 'none'; });
  document.body.appendChild(holder);
  const style = document.createElement('style');
  style.textContent = `html,body{margin:0!important;padding:0!important;background:#f1e9dc;height:auto!important;min-height:0!important;overflow:visible!important;display:block!important}
    #export{display:block}
    #export .v{width:1440px!important;height:810px;aspect-ratio:auto!important;break-after:page;page-break-after:always}
    @page{size:1440px 810px;margin:0}`;
  document.head.appendChild(style);
  return frames.length;
});
await page.waitForTimeout(800);

const frames = await page.$$('#export .v');
for (let i = 0; i < frames.length; i++) await frames[i].screenshot({ path: `${outDir}/${names[i] ?? 'screen-' + i}.png` });
await page.pdf({ path: `${outDir}/VIP-design-v9.pdf`, width: '1440px', height: '810px', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
console.log(JSON.stringify({ screens: count }));
await browser.close();
