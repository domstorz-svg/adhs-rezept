import { expect, request, test } from '@playwright/test';
import { activationSlot, freshPatient, staffLogin } from './helpers';

test.describe('Praxis-Cockpit', () => {
  test('Ärztin: Fokus-Modus mit Rückgängig-Fenster', async ({ page, baseURL }) => {
    // Eigene offene Bestellung anlegen, damit der Test nicht von Demo-Daten abhängt.
    const p = await freshPatient(baseURL!, { tablets: 2 });
    const posts: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && /\/orders\/[^/]+\/(approve|control)$/.test(r.url())) posts.push(r.url()); });
    await placeOrder(baseURL!, p);

    await staffLogin(page, /Keller/);
    await expect(page.getByRole('heading', { name: 'Freigaben' })).toBeVisible();
    // Dringendste zuerst: 2 Tabletten Vorrat liegt vorne oder gleichauf; gezielt per Liste öffnen.
    await page.getByRole('button', { name: 'Liste' }).click();
    await page.getByRole('button', { name: new RegExp(p.name.replace('.', '\\.')) }).click();
    await expect(page.locator('.fname')).toHaveText(p.name);

    await page.keyboard.press('f');
    await expect(page.locator('.undo')).toContainText(`${p.name}: wird freigegeben`);
    await expect(page.locator('.fname')).not.toHaveText(p.name);
    await page.keyboard.press('z');
    await expect(page.locator('.fname')).toHaveText(p.name);
    await page.waitForTimeout(5_500);
    expect(posts, 'nach Rückgängig nichts gesendet').toHaveLength(0);

    await page.keyboard.press('f');
    await expect(page.getByRole('status').filter({ hasText: `${p.name}: freigegeben` })).toBeVisible({ timeout: 8_000 });
    expect(posts).toHaveLength(1);
  });

  test('Praxisleitung: nur Kennzahlen, BtM pseudonymisiert, Protokoll intakt', async ({ page }) => {
    await staffLogin(page, /Meier/);
    const tabs = page.getByRole('navigation', { name: 'Cockpit-Bereiche' }).getByRole('button');
    await expect(tabs).toHaveText(['Auswertung', 'BtM-Übersicht', 'Protokoll']);
    await tabs.filter({ hasText: 'BtM-Übersicht' }).click();
    await expect(page.getByText('Für die Praxisleitung pseudonymisiert.')).toBeVisible();
    await expect(page.locator('table')).not.toContainText(/Luca|Nina|Sara|Marc|Jonas|Elena/);
    await tabs.filter({ hasText: 'Protokoll' }).click();
    await expect(page.getByText(/Hash-Kette geprüft/)).toBeVisible();
  });

  test('Admin: Verwaltung ohne Gesundheitsdaten', async ({ page }) => {
    await staffLogin(page, /IT-Admin/);
    await expect(page.getByRole('heading', { name: 'Verwaltung' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Medikament' })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/Methylphenidat|Lisdexamfetamin/);
    // Keine Konto-Übernahme: Codes und neue Patienten nur durch die MPA.
    await expect(page.getByRole('button', { name: 'Patient anlegen' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Neuer Code' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Praxis-Konten' })).toBeVisible();
  });
});

/** Bestellung als Patient über die API (Aktivierung + Bestellung), ohne Oberfläche. */
async function placeOrder(baseURL: string, p: { code: string; birthYear: number }) {
  const ctx = await request.newContext({ baseURL });
  await activationSlot();
  const a = await ctx.post('/api/patient/activate', { data: { code: p.code, birthYear: p.birthYear, deviceName: 'E2E', pin: '482913' } });
  expect(a.status(), await a.text()).toBe(200);
  const { token } = await a.json();
  const o = await ctx.post('/api/patient/orders', { headers: { authorization: `Bearer ${token}` }, data: { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut', months: 1 } });
  expect(o.status(), await o.text()).toBe(200);
  await ctx.dispose();
}
