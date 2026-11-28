import { chromium } from '@playwright/test';
const [url, out] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' });
const results = {};
// Check at three window widths so the containment rule holds beyond one screenshot size.
for (const width of [1100, 1300, 1700]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto(url); await page.waitForTimeout(1200);
  if (width === 1300) { const secs = await page.$$('.v'); for (let i = 0; i < secs.length; i++) await secs[i].screenshot({ path: `${out}-${i}.png` }); }
  results[width] = await page.evaluate(() => {
    const bad = [];
    const panels = '.pop, .box, .win, .form, .vb, .fcol, .card2, .drawer, .tool, .timer, .vitals > div, .stat, .chart, .report, .cmp > div, .mi, .tree span, .sb, .orb, .btn, .pbtn, .fsel, .nametag, .acts4 span, .k, .st, .sure';
    document.querySelectorAll('.v').forEach((v, vi) => {
      const vr = v.getBoundingClientRect();
      v.querySelectorAll('*').forEach(el => {
        const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
        if (getComputedStyle(el).position === 'absolute' && el.parentElement === v) {
          if (r.left < vr.left - 1 || r.right > vr.right + 1 || r.bottom > vr.bottom + 1) {
            if (!el.matches('.room, .glow, .veil, .pt, .pb, .drawer')) bad.push(`${vi}: ${el.className} leaves the frame`);
          }
          return;
        }
        // Every element must stay inside the nearest framed ancestor (a panel, card, control).
        const box = el.parentElement && el.parentElement.closest(panels);
        if (!box || !v.contains(box)) return;
        const b = box.getBoundingClientRect();
        if (r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1) {
          const t = (el.textContent || '').trim().slice(0, 30);
          bad.push(`${vi}: <${el.tagName.toLowerCase()} ${el.className}> "${t}" outside ${box.className}`);
        }
      });
      // Text nodes themselves: every line box must sit inside the element that holds it.
      const walker = document.createTreeWalker(v, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.textContent.trim()) continue;
        const host = n.parentElement; const hb = host.getBoundingClientRect();
        const rg = document.createRange(); rg.selectNodeContents(n);
        for (const lr of rg.getClientRects()) {
          if (lr.left < hb.left - 1 || lr.right > hb.right + 1 || lr.top < hb.top - 1 || lr.bottom > hb.bottom + 1) { bad.push(`${vi}: text "${n.textContent.trim().slice(0, 30)}" spills out of <${host.tagName.toLowerCase()} ${host.className}>`); break; }
        }
        const panel = host.closest(panels);
        if (panel && v.contains(panel)) { const pb = panel.getBoundingClientRect();
          for (const lr of rg.getClientRects()) if (lr.left < pb.left - 1 || lr.right > pb.right + 1) { bad.push(`${vi}: text "${n.textContent.trim().slice(0, 30)}" spills out of ${panel.className}`); break; } }
      }
      // Text that is clipped by its own box (overflow hidden + scrollWidth bigger).
      v.querySelectorAll('.fsel, .btn, .pbtn, .tool, .k, .st').forEach(el => { if (el.scrollWidth > el.clientWidth + 1) bad.push(`${vi}: clipped text in ${el.className} "${el.textContent.trim().slice(0, 30)}"`); });
    });
    return [...new Set(bad)];
  });
  await page.close();
}
console.log(JSON.stringify(results, null, 1));
await browser.close();
