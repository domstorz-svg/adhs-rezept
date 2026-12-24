import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, request, test, type APIRequestContext, type Page } from '@playwright/test';

export const PASSWORD = 'Demo-Praxis-2026';
const H = { 'x-requested-with': 'cockpit' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Cockpit-Anmeldung über die API (Passwort + Demo-2FA-Code). Jeder 2FA-Code gilt nur einmal, daher ggf. aufs nächste Fenster warten. */
export async function staffApi(baseURL: string, email: string): Promise<APIRequestContext> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const ctx = await request.newContext({ baseURL, extraHTTPHeaders: H });
    const login = await ctx.post('/api/staff/auth/login', { data: { email, password: PASSWORD } });
    // Anmelde-Limit (10/min pro IP) einhalten statt es zu lockern.
    if (login.status() === 429) { await ctx.dispose(); await sleep(61_000); continue; }
    expect(login.status(), await login.text()).toBe(200);
    if ((await login.json()).next === 'MFA_SETUP') await ctx.post('/api/staff/auth/mfa/setup');
    const dc = await ctx.get('/api/staff/auth/demo-code');
    if (dc.status() === 409) { await ctx.dispose(); await sleep(31_000); continue; }
    const verify = await ctx.post('/api/staff/auth/mfa/verify', { data: { code: (await dc.json()).code } });
    if (verify.status() === 401) { await ctx.dispose(); await sleep(31_000); continue; }
    expect(verify.status(), await verify.text()).toBe(200);
    return ctx;
  }
  throw new Error(`Anmeldung ${email} fehlgeschlagen`);
}

/** Cockpit-Anmeldung über die Oberfläche, so wie eine Testperson klickt. */
export async function staffLogin(page: Page, who: RegExp) {
  test.setTimeout(240_000);
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.goto('/');
    await page.getByRole('button', { name: who }).click();
    await page.getByRole('button', { name: 'Weiter' }).click();
    const limited = page.getByText('Zu viele Anfragen');
    await expect(limited.or(page.getByRole('button', { name: /Code ohne App/ }))).toBeVisible();
    if (await limited.isVisible()) { await sleep(61_000); continue; }
    await page.getByRole('button', { name: /Code ohne App/ }).click();
    const wait = page.getByText(/30 Sekunden warten/);
    const code = page.getByLabel('6-stelliger Code');
    await expect.poll(async () => (await wait.isVisible()) || (await code.inputValue()).length === 6).toBe(true);
    if (await wait.isVisible()) { await sleep(31_000); continue; }
    await page.getByRole('button', { name: 'Anmelden' }).click();
    const err = page.getByText(/schon verwendet/);
    await expect(err.or(page.getByRole('button', { name: 'Abmelden', exact: true }))).toBeVisible();
    if (await err.isVisible()) { await sleep(31_000); continue; }
    return;
  }
  throw new Error('Cockpit-Anmeldung fehlgeschlagen');
}

// Eine MPA-Sitzung für alle Tests (spart die 30-Sek.-Wartezeit des 2FA-Replay-Schutzes).
let mpaCtx: Promise<APIRequestContext> | undefined;
const mpaSession = (baseURL: string) => (mpaCtx ??= staffApi(baseURL, 'brunner@demo.example'));

export type FreshPatient = { id: string; ref: string; name: string; birthYear: number; code: string };

/** Legt über die MPA einen neuen Demo-Patienten an. So laufen die App-Tests beliebig oft ohne Datenbank-Reset. */
export async function freshPatient(baseURL: string, opts: { tablets?: number } = {}): Promise<FreshPatient> {
  const mpa = await mpaSession(baseURL);
  const meta = await (await mpa.get('/api/staff/meta')).json();
  const me = await (await mpa.get('/api/staff/auth/me')).json();
  const site = meta.sites.find((s: any) => me.site_ids?.includes(s.id)) ?? meta.sites[0];
  const doctor = meta.doctors.find((d: any) => /Keller/.test(d.display_name)) ?? meta.doctors[0];
  const name = `E2E ${Math.random().toString(36).slice(2, 7).toUpperCase()}.`;
  const birthYear = 1995;
  const r = await mpa.post('/api/staff/patients', {
    data: { name, birthYear, siteId: site.id, pharmacyId: meta.pharmacies[0].id, doctorId: doctor.id, medication: 'Methylphenidat ret. 36 mg', doseSchema: '1-0-0', tabletsOnHand: opts.tablets ?? 5 },
  });
  expect(r.status(), await r.text()).toBe(200);
  const p = await r.json();
  return { id: p.id, ref: p.ref, name, birthYear, code: p.activationCode };
}

// Die API erlaubt 5 Aktivierungen pro Minute und IP (Schutz vor Raten). Die Tests halten sich daran.
// Projekte laufen in eigenen Prozessen, darum liegen die Zeitpunkte in einer Datei (wird pro Lauf mit test-results geleert).
const SLOT_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-results', '.activations.json');
export async function activationSlot() {
  let list: number[] = [];
  try { list = JSON.parse(readFileSync(SLOT_FILE, 'utf8')); } catch { /* erster Aufruf */ }
  const now = Date.now();
  list = list.filter((t) => now - t < 61_000);
  if (list.length >= 4) { await sleep(61_000 - (now - list[0])); list = list.slice(1); }
  list.push(Date.now());
  mkdirSync(dirname(SLOT_FILE), { recursive: true });
  writeFileSync(SLOT_FILE, JSON.stringify(list));
}

/** App aktivieren: Code → Jahrgang → PIN → PIN wiederholen. */
export async function activateApp(page: Page, p: FreshPatient, pin = '482913', autopilot = true) {
  await activationSlot();
  await page.goto('/app/');
  await page.getByText("Los geht's").click();
  await page.getByLabel('Aktivierungscode').fill(p.code);
  await page.getByText('Weiter').click();
  await page.getByLabel('Jahrgang').fill(String(p.birthYear));
  await page.getByText('Weiter').click();
  await typePin(page, pin);
  await page.waitForTimeout(200);
  await typePin(page, pin);
  // Einmalig: Autopilot wählen (Standard an).
  await expect(page.getByText(/Soll die App dein Rezept/)).toBeVisible();
  await page.getByText(autopilot ? 'Ja, so machen' : 'Lieber selbst bestellen', { exact: true }).click();
  await expect(page.getByText(/Dein Vorrat reicht bis|Praxis ist dran|Liegt bereit|Neues Rezept/)).toBeVisible();
}

export async function typePin(page: Page, pin: string) {
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
}

/** Öffnet eine Unterseite über «Ich». */
export async function openPage(page: Page, title: string) {
  const back = page.getByRole('button', { name: 'Zurück', exact: true });
  if (await back.isVisible()) await back.click();
  await page.getByRole('tab', { name: /Ich/ }).click();
  await page.getByRole('button', { name: new RegExp(`^${title}`) }).click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
}

/** Praxis-Seite über die API: freigeben, drucken, unterschreiben, versenden, in der Apotheke eingetroffen. */
export async function orderReady(baseURL: string, patient: string, months: 1 | 3) {
  const doc = await staffApi(baseURL, 'keller@demo.example');
  const list = await (await doc.get('/api/staff/orders/open')).json();
  const o = list.find((x: any) => JSON.stringify(x).includes(patient));
  expect(o, `Bestellung von ${patient}`).toBeTruthy();
  const ok = async (r: { status(): number; text(): Promise<string> }) => expect(r.status(), await r.text()).toBe(200);
  await ok(await doc.post(`/api/staff/orders/${o.id}/approve`, { data: { months, justified: true, override: { reason: 'E2E-Test, Vorrat geprüft' } } }));
  await doc.dispose();
  const mpa = await mpaSession(baseURL);
  await ok(await mpa.post(`/api/staff/orders/${o.id}/printed`));
  await ok(await mpa.post(`/api/staff/orders/${o.id}/signed`));
  await ok(await mpa.post(`/api/staff/orders/${o.id}/ship`, { data: { formNo: `E2E ${Date.now()}` } }));
  await ok(await mpa.post(`/api/staff/orders/${o.id}/ready`));
}
