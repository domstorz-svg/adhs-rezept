import { expect, request, test } from '@playwright/test';
import { activationSlot, staffApi, staffLogin } from './helpers';

// Sicherheit und Rollen in der Oberfläche. Nutzt Konten, die die anderen Tests nicht verwenden (2FA-Codes gelten nur einmal).
test.describe('Cockpit: Rollen und Sicherheit', () => {
  test('Springer-MPA (zwei Standorte): richtige Bereiche, kein Freigeben, nur eigene Standorte; Nachricht mit HTML wird nur als Text gezeigt', async ({ page, baseURL }) => {
    // Patientin an Standort B (über MPA Rossi angelegt) schickt eine Nachricht mit HTML/Script.
    const rossi = await staffApi(baseURL!, 'rossi@demo.example');
    const meta = await (await rossi.get('/api/staff/meta')).json();
    const name = `XSS ${Math.random().toString(36).slice(2, 6).toUpperCase()}.`;
    const created = await rossi.post('/api/staff/patients', {
      data: { name, birthYear: 1993, siteId: meta.sites[0].id, pharmacyId: meta.pharmacies[0].id, doctorId: meta.doctors[0].id, medication: 'Methylphenidat 10 mg', doseSchema: '1-0-0', tabletsOnHand: 20 },
    });
    expect(created.status(), await created.text()).toBe(200);
    const { activationCode } = await created.json();
    const pt = await request.newContext({ baseURL });
    await activationSlot();
    const a = await pt.post('/api/patient/activate', { data: { code: activationCode, birthYear: 1993, deviceName: 'E2E', pin: '482913' } });
    const { token } = await a.json();
    const evil = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
    expect((await pt.post('/api/patient/messages', { headers: { authorization: `Bearer ${token}` }, data: { body: evil } })).status()).toBe(200);

    let dialogs = 0;
    page.on('dialog', (d) => { dialogs++; void d.dismiss(); });
    await staffLogin(page, /Weber/);
    const tabs = page.getByRole('navigation', { name: 'Cockpit-Bereiche' }).getByRole('button');
    await expect(tabs).toHaveText([/Versand/, /Droht Lücke/, /Freigaben/, /Kontrollen/, /Nachrichten/, /Verwaltung/]);

    // Freigaben: MPA sieht, kann aber nicht entscheiden.
    await tabs.filter({ hasText: 'Freigaben' }).click();
    const approve = page.getByRole('button', { name: /^Freigeben/ });
    if (await approve.count()) await expect(approve.first()).toBeDisabled();

    // Verwaltung: nur Standorte B und C.
    await tabs.filter({ hasText: 'Verwaltung' }).click();
    await expect(page.getByText(name)).toBeVisible();
    await expect(page.locator('table').first()).not.toContainText('Standort A');
    await expect(page.locator('table').first()).toContainText('Standort C');

    // Nachricht: Text wörtlich sichtbar, kein Element, kein Script.
    await tabs.filter({ hasText: 'Nachrichten' }).click();
    await page.getByRole('button', { name: new RegExp(name.replace('.', '\\.')) }).click();
    await expect(page.locator('.bubble').filter({ hasText: '<img src=x' })).toBeVisible();
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
    expect(await page.locator('.thread img').count()).toBe(0);
    expect(dialogs).toBe(0);

    // Abmelden: Cookie ist danach wertlos.
    await page.getByRole('button', { name: 'Abmelden', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Weiter' })).toBeVisible();
    expect((await page.request.get('/api/staff/patients')).status()).toBe(401);
    await rossi.dispose(); await pt.dispose();
  });

  test('Inaktivität: Vorwarnung eine Minute vorher, «Weiterarbeiten» hält die Sitzung, sonst Abmeldung mit Erklärung', async ({ page }) => {
    await page.clock.install();
    await staffLogin(page, /Graf/);
    await expect(page.getByRole('heading', { name: 'Rezept-Versand' })).toBeVisible();
    // Fehler verhindern: «Versendet» erst mit Formular-Nummer.
    // Seed: Saras Bestellung (Standort C) ist freigegeben → drucken, unterschreiben, dann Formular-Nr.
    const sara = page.locator('tr', { hasText: 'Sara K.' }).first();
    if (await sara.getByRole('button', { name: 'Drucken' }).count()) {
      const [popup] = await Promise.all([page.context().waitForEvent('page'), sara.getByRole('button', { name: 'Drucken' }).click()]);
      await popup.close();
      await expect(sara.getByRole('button', { name: 'Unterschrieben' })).toBeVisible();
    }
    if (await sara.getByRole('button', { name: 'Unterschrieben' }).count()) await sara.getByRole('button', { name: 'Unterschrieben' }).click();
    if (await sara.count()) await expect(sara.getByLabel('Formular-Nummer')).toBeVisible();
    const ship = page.getByRole('button', { name: 'Versendet' }).first();
    if (await sara.count()) await expect(ship).toBeVisible();
    if (await ship.count()) {
      await expect(ship).toBeDisabled();
      await page.getByLabel('Formular-Nummer').first().fill('ZH 0481 9999');
      await expect(ship).toBeEnabled();
      await page.getByLabel('Formular-Nummer').first().fill('');
    }
    // Automatische Abfragen (Zähler, Listen) sind als Hintergrund markiert und verlängern die Sitzung nicht.
    for (const tab of ['Versand', 'Kontrollen', 'Nachrichten']) {
      await page.getByRole('navigation', { name: 'Cockpit-Bereiche' }).getByRole('button', { name: new RegExp(tab) }).click();
      await page.waitForTimeout(300);
      const polls: { url: string; bg?: string }[] = [];
      const onReq = (r: import('@playwright/test').Request) => { if (r.url().includes('/api/staff/')) polls.push({ url: r.url(), bg: r.headers()['x-background'] }); };
      page.on('request', onReq);
      await page.clock.fastForward('00:31');
      await page.waitForTimeout(300);
      page.off('request', onReq);
      expect(polls.length, `${tab}: Abfragen im Hintergrund`).toBeGreaterThan(0);
      expect(polls.filter((p) => p.bg !== '1'), `${tab}: ohne Hintergrund-Markierung`).toEqual([]);
    }
    await page.clock.fastForward('14:05');
    const warn = page.getByRole('alertdialog', { name: 'Abmeldung in Kürze' });
    await expect(warn).toBeVisible();
    await expect(warn).toContainText('Sekunden');
    await warn.getByRole('button', { name: 'Weiterarbeiten' }).click();
    await expect(warn).toHaveCount(0);
    await page.clock.fastForward('16:00');
    await expect(page.getByText(/ohne Aktivität abgemeldet/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Weiter' })).toBeVisible();
  });

  test('Sicherheits-Header auf Cockpit und App, Cookie nicht für JavaScript lesbar', async ({ page, baseURL }) => {
    for (const path of ['/', '/app/']) {
      const r = await page.request.get(path);
      const h = r.headers();
      expect(h['content-security-policy'], path).toContain("default-src 'self'");
      expect(h['content-security-policy'], path).toContain("frame-ancestors 'none'");
      expect(h['x-content-type-options'], path).toBe('nosniff');
      expect(h['referrer-policy'], path).toBe('no-referrer');
    }
    // Fremde Seite kann das Cockpit nicht ohne eigenen Header ansprechen (CSRF).
    const ctx = await request.newContext({ baseURL });
    const r = await ctx.post('/api/staff/auth/login', { data: { email: 'graf@demo.example', password: 'x' } });
    expect(r.status()).toBe(403);
    await ctx.dispose();
    await page.goto('/');
    expect(await page.evaluate(() => document.cookie)).toBe('');
  });
});
