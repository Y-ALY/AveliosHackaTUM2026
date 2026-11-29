import type { Page } from '@playwright/test';

export function auditLayout(page: Page): Promise<{ sizes: number[]; overflow: string[] }> {
  return page.locator('main').evaluate(main => {
    const sizes = new Set<number>();
    const overflow = new Set<string>();
    const panels = [
      'main, nav, dialog, article, section, aside, form, fieldset, button, th, td, [role="tabpanel"]',
      '.panel, .scene-card, .scene-line, .scene-tools, .timer, .latency-badge, .exam-vitals > div, .debrief-stat',
    ].join(', ');
    const describe = (el: Element) => el.getAttribute('class') || el.localName;
    const outside = (r: DOMRect, b: DOMRect, vertical = true, horizontal = true) =>
      (horizontal && (r.left < b.left - 1 || r.right > b.right + 1)) || (vertical && (r.top < b.top - 1 || r.bottom > b.bottom + 1));
    // Scrollable content can extend past its panel only on an axis that actually scrolls.
    const scrollsBetween = (el: Element, panel: Element, axis: 'x' | 'y') => {
      for (let node = el.parentElement; node && node !== panel; node = node.parentElement) {
        const style = getComputedStyle(node);
        const overflow = axis === 'x' ? style.overflowX : style.overflowY;
        const extent = axis === 'x' ? node.scrollWidth - node.clientWidth : node.scrollHeight - node.clientHeight;
        if ((overflow === 'auto' || overflow === 'scroll') && extent > 1) return true;
      }
      return false;
    };

    const outsidePanel = (rect: DOMRect, el: Element, panel: Element) => outside(rect, panel.getBoundingClientRect(),
      !scrollsBetween(el, panel, 'y'), !scrollsBetween(el, panel, 'x'));

    for (const el of main.querySelectorAll<HTMLElement>('*')) {
      if (el.closest('.visually-hidden')) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height || !el.checkVisibility({ visibilityProperty: true })) continue;
      const panel = el.parentElement?.closest(panels);
      if (panel && outsidePanel(rect, el, panel)) {
        overflow.add(`${describe(el)} outside ${describe(panel)}`);
      }
      if (el.matches('input:not([type=checkbox],[type=radio]), textarea, select')) {
        sizes.add(parseFloat(getComputedStyle(el).fontSize));
      }
      if (el.matches('button, .timer, .latency-badge') && el.scrollWidth > el.clientWidth + 1) {
        overflow.add(`Clipped text in ${describe(el)}`);
      }
    }

    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const host = node.parentElement!;
      const text = node.textContent?.trim();
      if (!text || host.closest('.visually-hidden') || !host.checkVisibility({ visibilityProperty: true })) continue;
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (!line.width || !line.height) continue;
        sizes.add(parseFloat(getComputedStyle(host).fontSize));
        const panel = host.closest(panels);
        if (outside(line, host.getBoundingClientRect()) || (panel && outsidePanel(line, host, panel))) {
          overflow.add(`Text "${text.slice(0, 40)}" outside ${describe(host)}`);
        }
      }
    }
    return { sizes: [...sizes].sort((a, b) => a - b), overflow: [...overflow] };
  });
}
