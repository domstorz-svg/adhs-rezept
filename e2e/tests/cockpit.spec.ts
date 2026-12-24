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
    // Warteschlange nach Ampel: 2 Tabletten → Notfall, mit Grund.
    const queue = page.getByRole('navigation', { name: 'Warteschlange' });
    await expect(queue.locator('.qlane').first()).toContainText('Notfall');
    await queue.getByRole('button', { name: new RegExp(p.name.replace('.', '\\.')) }).click();
    await expect(page.locator('.fname')).toHaveText(p.name);
    await expect(page.locator('.why')).toContainText(/Vorrat reicht nur noch \d Tage?/);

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

  test('Ärztin: Routine-Stapel mit Einzelfreigabe pro Zeile, ⌘K und Nachricht mit N', async ({ page }) => {
    const posts: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && /\/orders\/[^/]+\/approve$/.test(r.url())) posts.push(r.url()); });
    await staffLogin(page, /Keller/);
    await page.getByRole('button', { name: /Routine-Stapel/ }).click();
    const stack = page.getByRole('table', { name: 'Routine-Stapel' });
    await expect(stack).toBeVisible(); // Demo: Tim W. und Lea H.
    const rows = stack.locator('tbody tr');
    const n = await rows.count();
    expect(n).toBeGreaterThan(0);
    // Jede Zeile einzeln: F gibt genau die gewählte Zeile frei (hier mit Rückgängig, damit die Demo-Daten bleiben).
    const first = (await rows.first().locator('b').first().textContent())!;
    await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('f');
    await expect(page.locator('.undo')).toContainText(`${first}: wird freigegeben`);
    await expect(rows).toHaveCount(n - 1);
    await page.keyboard.press('z');
    await expect(rows).toHaveCount(n);
    await page.waitForTimeout(5_500);
    expect(posts, 'nach Rückgängig nichts gesendet').toHaveLength(0);
    await expect(page.getByRole('button', { name: /alle freigeben/i })).toHaveCount(0);
    // N: Nachricht ohne die Strasse zu verlassen
    await page.keyboard.press('n');
    await expect(page.getByRole('dialog', { name: `Nachricht an ${first}` })).toBeVisible();
    await page.keyboard.press('Escape');
    // Stopp (Demo: Jonas, Kontrolle über 12 Monate): F öffnet den Dialog mit Begründung statt freizugeben.
    await page.getByRole('button', { name: 'Fokus' }).click();
    const jonas = page.getByRole('navigation', { name: 'Warteschlange' }).getByRole('button', { name: /Jonas B\./ });
    if (await jonas.count()) {
      await jonas.click();
      await expect(page.locator('.warn-box.stopp')).toContainText('Letzte Kontrolle vor über 12 Monaten');
      await page.keyboard.press('f');
      const dlg = page.getByRole('dialog', { name: 'Trotz Stopp freigeben' });
      await expect(dlg).toBeVisible();
      await expect(dlg.getByRole('button', { name: /Trotzdem freigeben/ })).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(page.locator('.undo')).toHaveCount(0);
    }
    await page.keyboard.press('ControlOrMeta+k');
    const pal = page.getByRole('dialog', { name: 'Suchen und springen' });
    await expect(pal).toBeVisible();
    await pal.getByLabel('Suchen').fill('Fokus');
    await page.keyboard.press('Enter');
    await expect(pal).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Fokus' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('Praxisleitung: nur Kennzahlen, BtM pseudonymisiert, Protokoll intakt', async ({ page }) => {
    await staffLogin(page, /Meier/);
    const tabs = page.getByRole('navigation', { name: 'Cockpit-Bereiche' }).getByRole('button');
    await expect(tabs).toHaveText(['Auswertung', 'BtM-Übersicht', 'Warnbericht', 'Protokoll']);
    const ns = page.getByRole('region', { name: 'Nordstern' });
    await expect(ns).toContainText(/\d+(\.\d)? %/);
    await expect(ns).toContainText(/Ziel (erreicht|verfehlt) · über 95 %/);
    await expect(page.getByRole('table', { name: 'Notfälle pro Monat' })).toBeVisible();
    await tabs.filter({ hasText: 'Warnbericht' }).click();
    await expect(page.getByRole('heading', { name: 'Warnbericht' })).toBeVisible();
    await expect(page.locator('table')).toContainText('Letzte Kontrolle vor über 12 Monaten');
    await expect(page.locator('table')).not.toContainText(/Luca|Nina|Sara|Marc|Jonas|Elena/);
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
    // Standorte ändern: Dialog zeigt die heutigen Standorte, Speichern wirkt sofort. Danach wie vorher.
    const row = page.locator('tr', { hasText: 'weber@demo.example' });
    const before = (await row.locator('td').nth(1).textContent())!;
    for (let i = 0; i < 2; i++) {
      await row.getByRole('button', { name: /^Standorte von/ }).click();
      const dlg = page.getByRole('dialog', { name: 'Standorte ändern' });
      await dlg.getByRole('checkbox').first().click();
      await dlg.getByRole('button', { name: 'Speichern' }).click();
      await expect(dlg).toHaveCount(0);
      if (i === 0) await expect(row.locator('td').nth(1)).not.toHaveText(before);
    }
    await expect(row.locator('td').nth(1)).toHaveText(before);
    await expect(page.getByRole('button', { name: /^Austritt von/ })).toHaveCount(0);
  });

  test('MPA: Austritt eintragen und zurücknehmen', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 5 });
    await staffLogin(page, /Brunner/);
    await page.getByRole('navigation', { name: 'Cockpit-Bereiche' }).getByRole('button', { name: 'Verwaltung' }).click();
    const row = page.locator('tr', { hasText: p.name });
    await page.getByLabel('Patient suchen').fill(p.ref);
    await row.getByRole('button', { name: /^Austritt von/ }).click();
    const dlg = page.getByRole('dialog', { name: 'Austritt eintragen' });
    await dlg.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(row).not.toContainText('ausgetreten');
    await row.getByRole('button', { name: /^Austritt von/ }).click();
    await dlg.getByRole('button', { name: 'Austritt eintragen' }).click();
    await expect(row).toContainText('ausgetreten');
    await expect(row.getByRole('button', { name: 'Neuer Code' })).toHaveCount(0);
    await row.getByRole('button', { name: 'Austritt zurücknehmen' }).click();
    await expect(row).not.toContainText('ausgetreten');
  });
});

test.describe('Rezept-Strasse (MPA)', () => {
  test('Sammeldruck als PDF, Scan setzt «versendet», «Droht Lücke» mit Anruf', async ({ page }) => {
    await staffLogin(page, /Brunner/);
    await expect(page.getByRole('heading', { name: 'Rezept-Versand' })).toBeVisible();
    const batch = page.getByRole('button', { name: /Sammeldruck \(\d+\) als PDF/ });
    // Freigegebene Rezepte am Standort A gibt es nach dem Fokus-Test oben (oder aus früheren Läufen).
    if (await batch.isEnabled()) {
      const [dl] = await Promise.all([page.waitForEvent('download'), batch.click()]);
      expect(dl.suggestedFilename()).toBe('btm-sammeldruck.pdf');
      const row = page.locator('tbody tr').filter({ hasText: 'Gedruckt' }).first();
      await expect(row).toBeVisible();
      const no = (await row.locator('td.mono').first().textContent())!.trim();
      const scan = page.getByLabel('Scan: Strichcode oder Formularnummer');
      await scan.fill(no);
      await scan.press('Enter');
      await expect(page.getByText(`Gewählt: ${no}`, { exact: false })).toBeVisible();
      await scan.fill('ZH 0481 7001');
      await scan.press('Enter');
      await expect(page.getByRole('status').filter({ hasText: 'versendet mit Formular ZH 0481 7001' })).toBeVisible();
    }
    // Druckrand bleibt pro Arbeitsplatz gespeichert
    await page.getByRole('button', { name: 'links/rechts plus 0,5 mm' }).click();
    await expect(page.getByRole('group', { name: 'Druckrand links/rechts' })).toContainText('0.5 mm');
    await page.getByRole('button', { name: 'links/rechts minus 0,5 mm' }).click();

    await page.getByRole('navigation', { name: 'Cockpit-Bereiche' }).getByRole('button', { name: /Droht Lücke/ }).click();
    const ben = page.getByRole('article', { name: 'Ben K.' });
    await expect(ben).toBeVisible(); // Demo: 2 Tage Vorrat, keine Bestellung
    await ben.getByRole('button', { name: 'Nicht erreicht' }).click();
    await expect(ben.getByText(/Letzter Anruf: .*nicht erreicht/)).toBeVisible();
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
