import { expect, test, type Page } from '@playwright/test';
import { staffLogin } from './helpers';
import { expectAccessible, expectTargets } from './a11y-helpers';

// Barrierefreiheit des Cockpits: WCAG 2.2 AA (axe-core), Zielgrösse ≥ 24 px (WCAG 2.5.8), Tastatur, Bewegung reduzieren, Text 200 %.
const check = async (page: Page, where: string) => { await expectAccessible(page, where); await expectTargets(page, 24, where); };
const tab = (page: Page, name: string | RegExp) => page.getByRole('navigation', { name: 'Cockpit-Bereiche' }).getByRole('button', { name });

test.describe('Cockpit: Barrierefreiheit', () => {
  test('Ärztin: Anmeldung, Freigaben, Stopp-Dialog, Suche, Stapel, Nachrichten, Warnbericht, Protokoll', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Keller/ })).toBeVisible();
    await check(page, 'Anmeldung');
    await staffLogin(page, /Keller/);
    await check(page, 'Freigaben');
    // Tastatur: Sprunglink als erstes Ziel
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Zum Inhalt springen' })).toBeFocused();
    const jonas = page.getByRole('navigation', { name: 'Warteschlange' }).getByRole('button', { name: /Jonas B\./ });
    if (await jonas.count()) {
      await jonas.click();
      await page.keyboard.press('f');
      await expect(page.getByRole('dialog', { name: 'Trotz Stopp freigeben' })).toBeVisible();
      await check(page, 'Stopp-Dialog');
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog', { name: 'Suchen und springen' })).toBeVisible();
    await check(page, 'Suche');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /Routine-Stapel/ }).click();
    await check(page, 'Stapel');
    for (const [t, h] of [['Nachrichten', 'Nachrichten'], ['Kontrollen', 'Kontrollen'], ['Warnbericht', 'Warnbericht'], ['Protokoll', 'Protokoll']] as const) {
      await tab(page, new RegExp(t)).click();
      await expect(page.getByRole('heading', { name: h, exact: true })).toBeVisible();
      await check(page, t);
    }
  });

  test('MPA: Versand, Droht Lücke, Verwaltung; Leitung: Auswertung', async ({ page }) => {
    test.setTimeout(180_000);
    await staffLogin(page, /Graf/);
    await check(page, 'Versand');
    await tab(page, /Droht Lücke/).click();
    await check(page, 'Droht Lücke');
    await tab(page, 'Verwaltung').click();
    await expect(page.getByRole('heading', { name: 'Verwaltung' })).toBeVisible();
    await check(page, 'Verwaltung');
    await page.getByRole('button', { name: 'Patient anlegen' }).click();
    await check(page, 'Patient anlegen');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Austritt von/ }).first().click();
    await check(page, 'Austritt');
  });

  test('Bewegung reduzieren und 200 % Schriftgrösse', async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await staffLogin(page, /Meier/);
    await expect(page.getByRole('region', { name: 'Nordstern' })).toBeVisible();
    const anim = await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).animationName !== 'none').length);
    expect(anim, 'keine Animation bei «Bewegung reduzieren»').toBe(0);
    await check(page, 'Auswertung');
    // Browser-Schriftgrösse verdoppeln: alles in rem, kein seitliches Scrollen der Seite
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await page.waitForTimeout(200);
    const fs = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
    expect(fs).toBeGreaterThanOrEqual(33);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, 'kein seitliches Scrollen bei 200 %').toBeLessThanOrEqual(1);
    await ctx.close();
  });
});
