import { expect, request, test } from '@playwright/test';
import { staffApi, staffLogin } from './helpers';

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
    const a = await pt.post('/api/patient/activate', { data: { code: activationCode, birthYear: 1993, deviceName: 'E2E', pin: '482913' } });
    const { token } = await a.json();
    const evil = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
    expect((await pt.post('/api/patient/messages', { headers: { authorization: `Bearer ${token}` }, data: { body: evil } })).status()).toBe(200);

    let dialogs = 0;
    page.on('dialog', (d) => { dialogs++; void d.dismiss(); });
    await staffLogin(page, /Weber/);
    const tabs = page.getByRole('navigation', { name: 'Cockpit-Bereiche' }).getByRole('button');
    await expect(tabs).toHaveText([/Versand/, /Freigaben/, /Kontrollen/, /Nachrichten/, /Verwaltung/]);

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
