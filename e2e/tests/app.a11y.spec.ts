import { expect, test, type Page } from '@playwright/test';
import { activationSlot, freshPatient, openPage, typePin } from './helpers';
import { expectAccessible, expectTargets } from './a11y-helpers';

// Barrierefreiheit der Patienten-App (Web-Vorschau): WCAG 2.2 AA (axe-core), Touch-Ziele ≥ 48 px (G11), Screenreader-Namen.
const check = async (page: Page, where: string) => { await expectAccessible(page, where); await expectTargets(page, 48, where); };

test.describe('Patienten-App: Barrierefreiheit', () => {
  test('alle Bildschirme: WCAG 2.2 AA und Ziele ≥ 48 px', async ({ page, baseURL }) => {
    test.setTimeout(180_000);
    const p = await freshPatient(baseURL!, { tablets: 5 });
    await activationSlot();
    await page.goto('/app/');
    await expect(page.getByText("Los geht's")).toBeVisible();
    await check(page, 'Start');
    await page.getByText("Los geht's").click();
    await page.getByLabel('Aktivierungscode').fill(p.code);
    await check(page, 'Code');
    await page.getByText('Weiter').click();
    await page.getByLabel('Jahrgang').fill(String(p.birthYear));
    await check(page, 'Jahrgang');
    await page.getByText('Weiter').click();
    await check(page, 'PIN');
    await typePin(page, '482913');
    await page.waitForTimeout(200);
    await typePin(page, '482913');
    await expect(page.getByText(/Soll die App dein Rezept/)).toBeVisible();
    await check(page, 'Autopilot');
    await page.getByText('Ja, so machen', { exact: true }).click();
    await expect(page.getByText(/Dein Vorrat reicht bis/)).toBeVisible();
    await check(page, 'Heute');
    // Screenreader: dekorative Zeichen sind versteckt, Gruppen haben Namen
    await expect(page.getByRole('img', { name: '5 Tage Vorrat' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Heute' })).toBeVisible();
    await page.getByText('Später', { exact: true }).click();
    await check(page, 'Später');
    await page.getByText('Nachbestellen', { exact: true }).click();
    await expect(page.getByText('Frage 1 von 4')).toBeVisible();
    await check(page, 'Frage');
    await expect(page.getByRole('button', { name: 'Abbrechen', exact: true })).toBeVisible();
    for (const a of ['Gut', 'Keine', 'Gut', '1 Monat']) { await page.getByText(a, { exact: true }).first().click(); await page.waitForTimeout(400); }
    await expect(page.getByText('Fast fertig')).toBeVisible();
    await check(page, 'Zusammenfassung');
    await page.getByText('Senden', { exact: true }).click();
    await expect(page.getByText(/Gesendet\./)).toBeVisible();
    await check(page, 'Gesendet');
    await page.getByText('Zur Übersicht').click();
    await expect(page.getByText('Praxis ist dran')).toBeVisible();
    await check(page, 'Status');
    for (const t of ['Termine', 'Nachrichten', 'Ich']) {
      await page.getByRole('tab', { name: new RegExp(t) }).click();
      await page.waitForTimeout(300);
      await check(page, t);
    }
    for (const t of ['Dein Verlauf', 'Tägliche Einnahme', 'Vorrat nachzählen', 'Autopilot', 'Apotheke', 'Erinnerungen', 'Geräte']) {
      await openPage(page, t);
      await check(page, t);
    }
    await page.getByRole('button', { name: 'Zurück' }).click();
    await page.getByRole('button', { name: /^Reisen/ }).click();
    await check(page, 'Reise: Ziel');
    for (const a of [/^Schengen/, /^In 2 bis 4/, /^Bis 2 Wochen/]) await page.getByRole('button', { name: a }).click();
    await check(page, 'Reise: Zusammenfassung');
  });
});
