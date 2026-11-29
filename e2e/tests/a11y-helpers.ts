import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** WCAG 2.2 AA mit axe-core; schlägt mit einer lesbaren Liste der Verstösse fehl. */
export async function expectAccessible(page: Page, where: string) {
  // Einblende-Animationen abwarten (sonst misst axe Zwischenstände mit halber Deckkraft).
  await page.waitForTimeout(600);
  const r = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const list = r.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length}× ${v.nodes.slice(0, 2).map((n) => `${n.target.join(' ')} ${n.html.slice(0, 90)} ${n.failureSummary?.split('\n')[1] ?? ''}`).join(' | ')}`);
  expect(list, `${where}: WCAG-Verstösse`).toEqual([]);
}

/** Alle bedienbaren Elemente mindestens min × min CSS-Pixel (G11: 48 px in der App). */
export async function expectTargets(page: Page, min: number, where: string) {
  const small = await page.evaluate((m) => {
    const els = [...document.querySelectorAll('button, [role="button"], [role="tab"], a[href], input, select, textarea, summary')] as HTMLElement[];
    return els.filter((e) => {
      const r = e.getBoundingClientRect();
      const st = getComputedStyle(e);
      if (!r.width || !r.height || st.visibility === 'hidden' || e.closest('[aria-hidden="true"]')) return false;
      return r.width < m || r.height < m;
    }).map((e) => `${(e.getAttribute('aria-label') ?? e.textContent ?? e.tagName).trim().slice(0, 30)} ${Math.round(e.getBoundingClientRect().width)}×${Math.round(e.getBoundingClientRect().height)}`);
  }, min);
  expect(small, `${where}: Touch-Ziele unter ${min} px`).toEqual([]);
}
