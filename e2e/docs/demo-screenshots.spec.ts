import { devices, expect, test, type Browser, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { staffApi, staffLogin, typePin } from '../tests/helpers';

// Klickt den ganzen Ablauf einmal durch und legt Screenshots für docs/DEMO.md ab.
// Legt eine erfundene Demo-Patientin «Mia S.» an (Standort B, Ärztin Keller).
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'screenshots');
mkdirSync(OUT, { recursive: true });

const desktop = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 };
const phone = { ...devices['Pixel 7'], deviceScaleFactor: 2 };
const shot = (page: Page, name: string, full = false) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full, animations: 'disabled' });

async function cockpit(browser: Browser, who: RegExp) {
  const ctx = await browser.newContext({ ...desktop, locale: 'de-CH', timezoneId: 'Europe/Zurich', reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await staffLogin(page, who);
  return page;
}

test('Demo-Rundgang mit Screenshots', async ({ browser, baseURL }) => {
  // 1) MPA legt die Patientin an (über die API, damit der Rundgang reproduzierbar ist).
  const rossi = await staffApi(baseURL!, 'rossi@demo.example');
  const meta = await (await rossi.get('/api/staff/meta')).json();
  const keller = meta.doctors.find((d: any) => /Keller/.test(d.display_name));
  // Für saubere Bilder auf frischer Demo laufen lassen (npm run demo:reset); sonst gibt es mehrere «Mia S.».
  const name = 'Mia S.';
  const r = await rossi.post('/api/staff/patients', { data: { name, birthYear: 1996, siteId: meta.sites[0].id, pharmacyId: meta.pharmacies[0].id, doctorId: keller.id, medication: 'Methylphenidat ret. 36 mg', doseSchema: '1-0-0', tabletsOnHand: 6 } });
  expect(r.status(), await r.text()).toBe(200);
  const { activationCode } = await r.json();

  // 2) Patienten-App: aktivieren
  const appCtx = await browser.newContext({ ...phone, locale: 'de-CH', timezoneId: 'Europe/Zurich', reducedMotion: 'reduce' });
  const app = await appCtx.newPage();
  await app.goto('/app/');
  await expect(app.getByText("Los geht's")).toBeVisible();
  await shot(app, 'app-01-start');
  await app.getByText("Los geht's").click();
  await app.getByLabel('Aktivierungscode').fill(activationCode);
  await shot(app, 'app-02-code');
  await app.getByText('Weiter').click();
  await app.getByLabel('Jahrgang').fill('1996');
  await app.getByText('Weiter').click();
  await typePin(app, '48');
  await shot(app, 'app-03-pin');
  await typePin(app, '2913');
  await app.waitForTimeout(300);
  await typePin(app, '482913');
  await expect(app.getByText(/Soll die App dein Rezept/)).toBeVisible();
  await shot(app, 'app-03b-autopilot');
  await app.getByText('Ja, so machen', { exact: true }).click();
  await expect(app.getByText(/Dein Vorrat reicht bis/)).toBeVisible();
  await app.waitForTimeout(400);
  await shot(app, 'app-04-heute');

  // 3) Nachbestellen in 4 Fragen
  await app.getByText('Nachbestellen').click();
  await expect(app.getByText('Frage 1 von 4')).toBeVisible();
  await shot(app, 'app-05-frage1');
  await app.getByText('Gut', { exact: true }).click();
  await expect(app.getByText('Frage 2 von 4')).toBeVisible();
  await app.getByText('Keine', { exact: true }).click();
  await expect(app.getByText('Frage 3 von 4')).toBeVisible();
  await app.getByText('Gut', { exact: true }).click();
  await expect(app.getByText('Frage 4 von 4')).toBeVisible();
  await app.getByText('1 Monat', { exact: true }).click();
  await expect(app.getByText('Fast fertig')).toBeVisible();
  await shot(app, 'app-06-zusammenfassung');
  await app.getByText('Senden', { exact: true }).click();
  await expect(app.getByText(/Gesendet\./)).toBeVisible();
  await shot(app, 'app-07-gesendet');
  await app.getByText('Zur Übersicht').click();
  await expect(app.getByText('Praxis ist dran')).toBeVisible();
  await shot(app, 'app-08-status-aerztin');

  // 4) Cockpit: Anmeldung (Bilder der Anmeldeseite ohne echte Anmeldung)
  const loginCtx = await browser.newContext({ ...desktop, locale: 'de-CH' });
  const lp = await loginCtx.newPage();
  await lp.goto('/');
  await expect(lp.getByRole('button', { name: /Keller/ })).toBeVisible();
  await shot(lp, 'cockpit-01-login');
  await loginCtx.close();

  // 5) Ärztin: Fokus-Freigabe
  const doc = await cockpit(browser, /Keller/);
  await expect(doc.getByRole('heading', { name: 'Freigaben' })).toBeVisible();
  await doc.getByRole('button', { name: /Routine-Stapel/ }).click();
  await expect(doc.getByRole('table', { name: 'Routine-Stapel' })).toBeVisible();
  await shot(doc, 'cockpit-02-routine-stapel');
  await doc.getByRole('button', { name: 'Fokus' }).click();
  await doc.getByRole('navigation', { name: 'Warteschlange' }).getByRole('button', { name: /Mia S\./ }).first().click();
  await expect(doc.locator('.fname')).toHaveText(name);
  await shot(doc, 'cockpit-03-fokus');
  await doc.keyboard.press('ControlOrMeta+k');
  await doc.getByRole('combobox', { name: 'Suchen', exact: true }).fill('Lea');
  await shot(doc, 'cockpit-03b-suchen');
  await doc.keyboard.press('Escape');
  await doc.keyboard.press('f');
  await expect(doc.locator('.undo')).toBeVisible();
  await shot(doc, 'cockpit-04-rueckgaengig');
  await expect(doc.getByRole('status').filter({ hasText: `${name}: freigegeben` })).toBeVisible({ timeout: 10_000 });
  // Stopp-Warnung (Jonas): F öffnet den Begründungs-Dialog
  await doc.getByRole('navigation', { name: 'Warteschlange' }).getByRole('button', { name: /Jonas B\./ }).click();
  await expect(doc.locator('.warn-box.stopp')).toBeVisible();
  await shot(doc, 'cockpit-04b-stopp');
  await doc.keyboard.press('f');
  await expect(doc.getByRole('dialog', { name: 'Trotz Stopp freigeben' })).toBeVisible();
  await shot(doc, 'cockpit-04c-stopp-begruendung');
  await doc.keyboard.press('Escape');
  await doc.getByRole('button', { name: /Kontrollen/ }).click();
  await expect(doc.getByRole('heading', { name: 'Kontrollen' })).toBeVisible();
  await shot(doc, 'cockpit-05-kontrollen');
  await doc.context().close();

  // 6) App zeigt «Unterwegs»/«Ärztin» aktualisiert, MPA versendet
  const mpa = await cockpit(browser, /Weber/);
  await mpa.getByRole('button', { name: /^Versand/ }).click();
  const row = mpa.locator('tr', { hasText: name }).first();
  await expect(row).toBeVisible();
  await shot(mpa, 'cockpit-06-versand', true);
  const [print] = await Promise.all([mpa.context().waitForEvent('page'), row.getByRole('button', { name: 'Drucken' }).click()]);
  await expect(print.getByRole('heading', { name: /Vorlage/ })).toBeVisible();
  await shot(print, 'cockpit-07-druckvorlage');
  await print.close();
  await expect(row.getByRole('button', { name: 'Unterschrieben' })).toBeVisible();
  await row.getByRole('button', { name: 'Unterschrieben' }).click();
  await row.getByLabel('Formular-Nummer').fill('ZH 0481 2299');
  await row.getByRole('button', { name: 'Versendet' }).click();
  await expect(row.getByRole('button', { name: /eingetroffen/ })).toBeVisible();
  await row.getByRole('button', { name: /eingetroffen/ }).click();
  await expect(row).toContainText('Liegt bereit');
  await mpa.getByRole('button', { name: /^Verwaltung/ }).click();
  await expect(mpa.getByRole('heading', { name: 'Verwaltung' })).toBeVisible();
  await shot(mpa, 'cockpit-08-verwaltung');
  await mpa.context().close();
  // «Droht Lücke» an Standort A (Ben K., 2 Tage, ohne Bestellung)
  const br = await cockpit(browser, /Brunner/);
  await br.getByRole('navigation', { name: 'Cockpit-Bereiche' }).getByRole('button', { name: /Droht Lücke/ }).click();
  await expect(br.getByRole('article', { name: 'Ben K.' })).toBeVisible();
  await br.getByText('Anruf-Skript').click();
  await shot(br, 'cockpit-06b-droht-luecke');
  await br.context().close();

  // 7) App: abholen
  await app.reload();
  await typePin(app, '482913');
  await expect(app.getByText(/Liegt bereit/)).toBeVisible();
  await shot(app, 'app-09-bereit');
  await app.getByText('Abgeholt', { exact: true }).click();
  await expect(app.getByText(/Vorrat bis/)).toBeVisible();
  await shot(app, 'app-10-abgeholt');
  await app.getByText('Zur Übersicht').click();
  await app.getByRole('tab', { name: /Termine/ }).click();
  await expect(app.getByText('Freie Video-Kontrollen')).toBeVisible();
  await shot(app, 'app-11-termine');
  await app.getByRole('tab', { name: /Nachrichten/ }).click();
  await shot(app, 'app-12-nachrichten');
  await app.getByRole('tab', { name: /Ich/ }).click();
  await expect(app.getByRole('button', { name: /^Reisen/ })).toBeVisible();
  await shot(app, 'app-13-ich', true);
  // Tägliche Einnahme einschalten und auf «Heute» notieren
  await app.getByRole('button', { name: /^Tägliche Einnahme/ }).click();
  await app.getByText('Einschalten', { exact: true }).last().click();
  await expect(app.getByText(/Eine kurze Erinnerung, ohne Medikamentenname/)).toBeVisible();
  await app.getByRole('button', { name: 'Zurück' }).click();
  // Verlauf und Reise
  await app.getByRole('button', { name: /^Dein Verlauf/ }).click();
  await expect(app.getByText(/^Abgeholt am/)).toBeVisible();
  await shot(app, 'app-15-verlauf');
  await app.getByRole('button', { name: 'Zurück' }).click();
  await app.getByRole('button', { name: /^Reisen/ }).click();
  for (const a of [/^Schengen/, /^In 2 bis 4/, /^Bis 2 Wochen/]) await app.getByRole('button', { name: a }).click();
  await expect(app.getByRole('button', { name: /^Bescheinigung anfragen/ })).toBeVisible();
  await shot(app, 'app-16-reise');
  for (let i = 0; i < 4; i++) await app.getByRole('button', { name: 'Zurück' }).click();
  await app.getByRole('tab', { name: /Heute/ }).click();
  await expect(app.getByText('Genommen', { exact: true })).toBeVisible();
  await shot(app, 'app-14-einnahme');
  await appCtx.close();

  // Autopilot: Luca hat 9 Tage Vorrat und einen früheren Check-in → fertig vorbereitet, ein Tipp.
  const luCtx = await browser.newContext({ ...phone, locale: 'de-CH', timezoneId: 'Europe/Zurich', reducedMotion: 'reduce' });
  const lu = await luCtx.newPage();
  await lu.goto('/app/');
  await lu.getByText("Los geht's").click();
  await lu.getByLabel('Aktivierungscode').fill('DEMO-LUCA');
  await lu.getByText('Weiter').click();
  await lu.getByLabel('Jahrgang').fill('1991');
  await lu.getByText('Weiter').click();
  await typePin(lu, '482913');
  await lu.waitForTimeout(300);
  await typePin(lu, '482913');
  await lu.getByText('Ja, so machen', { exact: true }).click();
  await expect(lu.getByText('Passt, senden')).toBeVisible();
  await shot(lu, 'app-04d-autopilot-bereit');
  await luCtx.close();

  // Notfall-Knopf: Noah P. (2 Tage Vorrat), neu angelegt durch die MPA
  const nr = await rossi.post('/api/staff/patients', { data: { name: 'Noah P.', birthYear: 1993, siteId: meta.sites[0].id, pharmacyId: meta.pharmacies[1].id, doctorId: keller.id, medication: 'Lisdexamfetamin 30 mg', doseSchema: '1-0-0', tabletsOnHand: 2 } });
  const noahCode = (await nr.json()).activationCode;
  const noCtx = await browser.newContext({ ...phone, locale: 'de-CH', timezoneId: 'Europe/Zurich', reducedMotion: 'reduce' });
  const no = await noCtx.newPage();
  await no.goto('/app/');
  await no.getByText("Los geht's").click();
  await no.getByLabel('Aktivierungscode').fill(noahCode);
  await no.getByText('Weiter').click();
  await no.getByLabel('Jahrgang').fill('1993');
  await no.getByText('Weiter').click();
  await typePin(no, '482913');
  await no.waitForTimeout(300);
  await typePin(no, '482913');
  await no.getByText('Ja, so machen', { exact: true }).click();
  await expect(no.getByRole('button', { name: /Ich habe fast nichts mehr/ })).toBeVisible();
  await shot(no, 'app-04e-notfall', true);
  await no.getByRole('button', { name: /Ich habe fast nichts mehr/ }).click();
  await expect(no.getByText(/ruft dich heute zurück\. Sie sagt dir/)).toBeVisible();
  await shot(no, 'app-04f-notfall-gesendet');
  await noCtx.close();

  // Wöchentliche Mini-Frage: Elena (Demo-Code) hat seit 8 Tagen nicht gezählt.
  const elCtx = await browser.newContext({ ...phone, locale: 'de-CH', timezoneId: 'Europe/Zurich', reducedMotion: 'reduce' });
  const el = await elCtx.newPage();
  await el.goto('/app/');
  await el.getByText("Los geht's").click();
  await el.getByLabel('Aktivierungscode').fill('DEMO-ELENA');
  await el.getByText('Weiter').click();
  await el.getByLabel('Jahrgang').fill('2001');
  await el.getByText('Weiter').click();
  await typePin(el, '482913');
  await el.waitForTimeout(300);
  await typePin(el, '482913');
  await el.getByText('Ja, so machen', { exact: true }).click();
  await expect(el.getByText(/Stimmt es noch\?/)).toBeVisible();
  await shot(el, 'app-04b-stimmt-es-noch', true);
  await el.getByText('Korrigieren', { exact: true }).click();
  await shot(el, 'app-04c-korrigieren', true);
  await elCtx.close();

  // 8) Praxisleitung und Admin
  const lead = await cockpit(browser, /Meier/);
  await expect(lead.getByRole('heading', { name: /Auswertung/ })).toBeVisible();
  await shot(lead, 'cockpit-09-auswertung');
  await lead.getByRole('button', { name: 'BtM-Übersicht' }).click();
  await expect(lead.getByText('Für die Praxisleitung pseudonymisiert.')).toBeVisible();
  await shot(lead, 'cockpit-10-btm');
  await lead.getByRole('button', { name: 'Warnbericht' }).click();
  await expect(lead.getByRole('heading', { name: 'Warnbericht' })).toBeVisible();
  await shot(lead, 'cockpit-10b-warnbericht');
  await lead.getByRole('button', { name: 'Protokoll' }).click();
  await expect(lead.getByText(/Hash-Kette geprüft/)).toBeVisible();
  await shot(lead, 'cockpit-11-protokoll');
  await lead.context().close();

  const admin = await cockpit(browser, /IT-Admin/);
  await expect(admin.getByRole('heading', { name: 'Praxis-Konten' })).toBeVisible();
  await shot(admin, 'cockpit-12-admin', true);
  await admin.context().close();
  await rossi.dispose();
});
