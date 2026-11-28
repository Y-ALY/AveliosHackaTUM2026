import type { Page } from '@playwright/test';

export function auditLayout(page: Page): Promise<{ sizes: number[]; overflow: string[] }> {
  return page.locator('main').evaluate(main => {
    const sizes = new Set<number>();
    const overflow = new Set<string>();
    const panels = [
      'main, nav, dialog, article, section, aside, form, fieldset, button, th, td, [role="tabpanel"]',
      '.panel, .scene-card, .scene-line, .scene-tools, .timer, .latency-badge, .exam-vitals > div, .debrief-stat',
    ].join(', ');
    // Chromium can return rectangles for the skipped contents of a closed <details>.
    const closedDetailsContent = (el: Element) => {
      const details = el.closest('details:not([open])');
      return details && details !== el && el.closest('summary')?.parentElement !== details;
    };
    const describe = (el: Element) => el.getAttribute('class') || el.localName;
    const outside = (r: DOMRect, b: DOMRect, vertical = true) =>
      r.left < b.left - 1 || r.right > b.right + 1 || (vertical && (r.top < b.top - 1 || r.bottom > b.bottom + 1));
    // Content inside a vertically scrolling area may extend below its panel by design; it must still fit sideways.
    const scrollsBetween = (el: Element, panel: Element) => {
      for (let node = el.parentElement; node && node !== panel; node = node.parentElement) {
        const { overflowY } = getComputedStyle(node);
        if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 1) return true;
      }
      return false;
    };

    for (const el of main.querySelectorAll<HTMLElement>('*')) {
      const rect = el.getBoundingClientRect();
      if (closedDetailsContent(el) || !rect.width || !rect.height || getComputedStyle(el).visibility === 'hidden') continue;
      const panel = el.parentElement?.closest(panels);
      if (panel && outside(rect, panel.getBoundingClientRect(), !scrollsBetween(el, panel))) {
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
      if (closedDetailsContent(host) || !text || getComputedStyle(host).visibility === 'hidden') continue;
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (!line.width || !line.height) continue;
        sizes.add(parseFloat(getComputedStyle(host).fontSize));
        const panel = host.closest(panels);
        if (outside(line, host.getBoundingClientRect()) || (panel && outside(line, panel.getBoundingClientRect(), !scrollsBetween(host, panel)))) {
          overflow.add(`Text "${text.slice(0, 40)}" outside ${describe(host)}`);
        }
      }
    }
    return { sizes: [...sizes].sort((a, b) => a - b), overflow: [...overflow] };
  });
}
