import { expect, test } from '@playwright/test';
import { activateApp, freshPatient, openPage, orderReady, typePin } from './helpers';

test.describe('Patienten-App (Web-Vorschau)', () => {
  test('Aktivieren und in 4 Fragen nachbestellen', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 5 });
    await activateApp(page, p);
    await expect(page.getByText('Du bist dran')).toBeVisible();

    await page.getByText('Nachbestellen', { exact: true }).click();
    await expect(page.getByText('Frage 1 von 4')).toBeVisible();
    // Doppeltipp darf keine Frage überspringen
    await page.getByText('Gut', { exact: true }).first().dblclick();
    await expect(page.getByText('Frage 2 von 4')).toBeVisible();
    await page.getByText('Keine', { exact: true }).click();
    await expect(page.getByText('Frage 3 von 4')).toBeVisible();
    await page.getByText('Gut', { exact: true }).first().click();
    await expect(page.getByText('Frage 4 von 4')).toBeVisible();
    await page.getByText('1 Monat', { exact: true }).click();
    await expect(page.getByText('Fast fertig')).toBeVisible();
    // Antwort in der Zusammenfassung ändern, ohne alles neu zu beantworten
    await page.getByRole('button', { name: /Schlaf: Gut\. Ändern/ }).click();
    await expect(page.getByText('Frage 3 von 4')).toBeVisible();
    await page.getByText('Mittel', { exact: true }).click();
    await expect(page.getByText('Fast fertig')).toBeVisible();
    await expect(page.getByRole('button', { name: /Schlaf: Mittel/ })).toBeVisible();
    await page.getByText('Senden', { exact: true }).click();
    await expect(page.getByText('Du musst jetzt nichts mehr tun.', { exact: false })).toBeVisible();

    await page.getByText('Zur Übersicht').click();
    await expect(page.getByText('Praxis ist dran')).toBeVisible();
    // Statusleiste mit Zeitstempel und Prognose aus den Durchlaufzeiten der Praxis
    await expect(page.getByText(/^Bereit meist bis (heute|morgen|Mo|Di|Mi|Do|Fr|Sa|So) (Vormittag|Mittag|Nachmittag|Abend)\.$/)).toBeVisible();
    await expect(page.getByText(/^~(heute|morgen|Mo|Di|Mi|Do|Fr|Sa|So)$/).first()).toBeVisible();
    await expect(page.getByText(/0 Tage ohne Lücke/)).toHaveCount(0);
  });

  test('Autopilot: einmal wählen, unter «Ich» Schwelle ändern und ausschalten', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 30 });
    await activateApp(page, p, '482913', true);
    await openPage(page, 'Autopilot');
    await expect(page.getByText('An: Wenn noch 10 Tage übrig sind, liegt die Bestellung bereit.')).toBeVisible();
    await page.getByRole('button', { name: 'Einen Tag mehr' }).click();
    await expect(page.getByText('An: Wenn noch 11 Tage übrig sind, liegt die Bestellung bereit.')).toBeVisible();
    await page.getByText('Ausschalten', { exact: true }).click();
    await expect(page.getByText('Aus: Du bestellst selbst.')).toBeVisible();
  });

  test('Erinnerungen: Anker wählen, «Später» nur mit konkretem Anker', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 5 });
    await activateApp(page, p);
    await page.getByText('Später', { exact: true }).click();
    await page.getByText('Wenn ich zu Hause bin', { exact: true }).click();
    await expect(page.getByText(/Okay\. Wir erinnern dich .* um \d\d:\d\d\./)).toBeVisible();
    await openPage(page, 'Erinnerungen');
    await expect(page.getByText('Höchstens eine pro Tag, nie zwischen 21 und 7 Uhr. Sie enden, sobald du bestellt hast.')).toBeVisible();
    await page.getByRole('button', { name: '09:00' }).click();
    await expect(page.getByRole('button', { name: '09:00' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('Notfall-Knopf unter 4 Tagen: ruhig, ohne Fragen, Praxis ruft zurück', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 2 });
    await activateApp(page, p);
    await expect(page.getByText('Kein Problem. Wir machen es jetzt schnell.')).toBeVisible();
    await page.getByRole('button', { name: /Ich habe fast nichts mehr/ }).click();
    await expect(page.getByText('Praxis ist dran')).toBeVisible();
    await expect(page.getByText(/ruft dich heute zurück\. Sie sagt dir/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Ich habe fast nichts mehr/ })).toHaveCount(0);
  });

  test('Halbe Bestellung bleibt: nach dem Neuladen «Weitermachen, wo du warst»', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 5 });
    await activateApp(page, p, '730514');
    await page.getByText('Nachbestellen', { exact: true }).click();
    await page.getByText('Mittel', { exact: true }).click();
    await expect(page.getByText('Frage 2 von 4')).toBeVisible();
    await page.reload();
    await typePin(page, '730514');
    await page.getByRole('button', { name: /Weitermachen, wo du warst.*Frage 2 von 4/ }).click();
    await expect(page.getByText('Frage 2 von 4')).toBeVisible();
    await page.getByText('Zurück').click();
    await expect(page.getByRole('button', { name: /^Mittel/ })).toHaveAttribute('aria-pressed', 'true');
  });

  test('Tägliche Einnahme: einschalten, «Genommen», Vorrat zählt mit, kein Vorwurf', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 20 });
    await activateApp(page, p);
    await openPage(page, 'Tägliche Einnahme');
    await expect(page.getByText('Aus. Auf Wunsch eine kurze Erinnerung pro Einnahme.')).toBeVisible();
    await page.getByText('Einschalten', { exact: true }).click();
    await expect(page.getByRole('button', { name: '07:30' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Zurück' }).click();
    await page.getByRole('tab', { name: /Heute/ }).click();
    const before = Number((await page.getByText(/\d+ Tabletten$/).first().textContent())!.match(/(\d+) Tabletten/)![1]);
    await page.getByText('Genommen', { exact: true }).click();
    await expect(page.getByText('Heute notiert')).toBeVisible();
    const after = Number((await page.getByText(/\d+ Tabletten$/).first().textContent())!.match(/(\d+) Tabletten/)![1]);
    expect(after === before - 1 || after === before, `Vorrat ${before} → ${after}`).toBe(true); // nach 8 Uhr schon eingerechnet
    await expect(page.locator('body')).not.toContainText(/vergessen|verpasst/i);
  });

  test('Vorrat korrigieren mit Plus/Minus, ohne Tastatur', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 20 });
    await activateApp(page, p);
    await openPage(page, 'Vorrat nachzählen');
    await expect(page.getByText(/Die App rechnet mit 20 Tabletten\./)).toBeVisible();
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Eine Tablette weniger' }).click();
    await expect(page.getByLabel('17 Tabletten', { exact: true })).toBeVisible();
    await page.getByText('Speichern', { exact: true }).click();
    await page.getByRole('tab', { name: /Heute/ }).click();
    await expect(page.getByText(/17 Tabletten/)).toBeVisible();
  });

  test('Sperren, falsche PIN zählt herunter, richtige entsperrt', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!);
    await activateApp(page, p, '730514');
    await page.getByRole('tab', { name: /Ich/ }).click();
    await page.getByText('App sperren').click();
    await expect(page.getByText('App entsperren')).toBeVisible();
    await typePin(page, '111112');
    await expect(page.getByText(/PIN falsch\. Noch 4 Versuche/)).toBeVisible();
    await typePin(page, '730514');
    await expect(page.getByText(/Dein Vorrat reicht bis|Praxis ist dran|Liegt bereit/)).toBeVisible();
  });

  test('Web-Vorschau: kein Geräte-Geheimnis im Browser-Speicher, Entsperren nach Neuladen', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!);
    await activateApp(page, p, '730514');
    const stored = await page.evaluate(() => localStorage.getItem('device'));
    expect(JSON.parse(stored!).deviceSecret).toBe('');
    const cookies = await page.context().cookies();
    const pdev = cookies.find((c) => c.name === 'pdev');
    expect(pdev?.httpOnly).toBe(true);
    expect(await page.evaluate(() => document.cookie)).not.toContain('pdev');

    await page.reload();
    await expect(page.getByText('App entsperren')).toBeVisible();
    await typePin(page, '730514');
    await expect(page.getByText(/Dein Vorrat reicht bis|Praxis ist dran|Liegt bereit/)).toBeVisible();
  });

  test('3-Monats-Rezept: einen Monat abholen, später den nächsten holen statt neu bestellen', async ({ page, baseURL }) => {
    test.setTimeout(240_000);
    const p = await freshPatient(baseURL!, { tablets: 3 });
    await activateApp(page, p, '730514');
    await page.getByText('Nachbestellen', { exact: true }).click();
    for (const a of ['Gut', 'Keine', 'Gut', '3 Monate']) await page.getByRole('button', { name: new RegExp(`^${a}`) }).click();
    await page.getByText('Senden', { exact: true }).click();
    await expect(page.getByText(/Gesendet\./)).toBeVisible();
    await orderReady(baseURL!, p.name, 3);
    await page.reload();
    await typePin(page, '730514');
    await expect(page.getByText(/^Liegt bereit in der/)).toBeVisible();
    await page.getByRole('button', { name: /^Abgeholt/ }).click();
    await expect(page.getByText('Wie viel hast du bekommen?')).toBeVisible();
    await page.getByRole('button', { name: /^1 Monat/ }).click();
    await page.getByText('Zur Übersicht').click();
    await expect(page.getByText(/sind noch 2 Monate offen/)).toBeVisible();
    // Der Vorrat geht zur Neige: abholen statt bestellen
    await openPage(page, 'Vorrat nachzählen');
    const minus = page.getByRole('button', { name: 'Eine Tablette weniger' });
    for (let i = 0; i < 27; i++) await minus.click();
    await page.getByText('Speichern', { exact: true }).click();
    await page.getByRole('tab', { name: /Heute/ }).click();
    await expect(page.getByText('Hol den nächsten Monat ab.')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Nachbestellen/ })).toHaveCount(0);
    // Apotheke ist gebunden, solange Bezüge offen sind
    await openPage(page, 'Apotheke');
    await page.getByRole('button', { name: /Apotheke/ }).filter({ hasNot: page.locator('[aria-pressed="true"]') }).last().click();
    await expect(page.getByText(/schon für die bisherige Apotheke bestimmt/)).toBeVisible();
    await openPage(page, 'Dein Verlauf');
    await expect(page.getByText(/· 3 Monate$/)).toBeVisible();
    await expect(page.getByText(/^Abgeholt am/)).toBeVisible();
  });

  test('Zurückziehen fragt einmal nach; Apotheke selbst wechseln', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 5 });
    await activateApp(page, p);
    await openPage(page, 'Apotheke');
    const other = page.locator('[role="button"][aria-pressed="false"]').first();
    const name = (await other.textContent())!;
    await other.click();
    await expect(page.getByText(/^Gemerkt\. Das nächste Rezept geht an/)).toBeVisible();
    const row = await page.getByRole('button', { name: /^Apotheke/ }).textContent();
    expect(name).toContain(row!.replace(/^Apotheke/, ''));
    await page.getByRole('tab', { name: /Heute/ }).click();
    await page.getByText('Nachbestellen', { exact: true }).click();
    for (const a of ['Gut', 'Keine', 'Gut', '1 Monat']) await page.getByRole('button', { name: new RegExp(`^${a}`) }).click();
    await page.getByText('Senden', { exact: true }).click();
    await page.getByText('Zur Übersicht').click();
    await page.getByText('Bestellung zurückziehen', { exact: true }).click();
    await page.getByText('Nein, lassen', { exact: true }).click();
    await expect(page.getByText('Praxis ist dran')).toBeVisible();
    await page.getByText('Bestellung zurückziehen', { exact: true }).click();
    await page.getByText('Ja, zurückziehen', { exact: true }).click();
    await expect(page.getByText('Nachbestellen', { exact: true })).toBeVisible();
  });

  test('Termin buchen und absagen; Reise: Bescheinigung in drei Fragen anfragen', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 5 });
    await activateApp(page, p);
    await page.getByRole('tab', { name: /Termine/ }).click();
    await page.getByRole('button', { name: /buchen$/ }).first().click();
    await expect(page.getByText('Gebucht', { exact: true })).toBeVisible();
    await page.getByText('Absagen', { exact: true }).click();
    await page.getByText('Ja, absagen', { exact: true }).click();
    await expect(page.getByText('Termin abgesagt.')).toBeVisible();
    await expect(page.getByText('Gebucht', { exact: true })).toHaveCount(0);

    await page.getByRole('tab', { name: /Nachrichten/ }).click();
    await page.getByRole('button', { name: /Ich reise ins Ausland/ }).click();
    await page.getByRole('button', { name: /^Anderes Land/ }).click();
    await page.getByLabel('Land').fill('Japan');
    await page.getByText('Weiter', { exact: true }).click();
    await page.getByRole('button', { name: /^In 2 bis 4 Wochen/ }).click();
    await page.getByRole('button', { name: /^Bis 2 Wochen/ }).click();
    await expect(page.getByText(/Botschaft oder dem Konsulat \(Japan\)/)).toBeVisible();
    await expect(page.getByText(/Dein Vorrat reicht jetzt für 5 Tage/)).toBeVisible();
    await page.getByRole('button', { name: /^Bescheinigung anfragen/ }).click();
    await expect(page.getByText('Angefragt. Fertig.')).toBeVisible();
    await page.getByRole('button', { name: 'Zurück' }).click();
    await expect(page.getByText(/Ziel: Japan/)).toBeVisible();
  });

  test('Ohne Verbindung: klare Meldung statt leerer Seite, «Nochmals versuchen» lädt', async ({ page, baseURL }) => {
    const p = await freshPatient(baseURL!, { tablets: 5 });
    await activateApp(page, p, '730514');
    await page.route('**/api/patient/home', (r) => r.abort());
    await page.reload();
    await typePin(page, '730514');
    await expect(page.getByText('Keine Verbindung')).toBeVisible();
    await page.unroute('**/api/patient/home');
    await page.getByText('Nochmals versuchen').click();
    await expect(page.getByText(/Dein Vorrat reicht bis/)).toBeVisible();
  });
});
