// Vorrats-Engine: Dosierplan mit Einzeldosen, Pausentage, Schweizer Zeit inkl. Zeitumstellung, Unsicherheit, Mini-Frage.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { supply, zurichTime, zurichDate } from '../src/supply.js';
import { buildApp } from '../src/server.js';
import { seed, DEMO_CODES } from '../src/seed.js';
import { pool, one } from '../src/db.js';

// Zeitpunkte in Schweizer Ortszeit (Dezember = UTC+1).
const at = (d: string, hm: string) => zurichTime(Number(d.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8, 10)), Number(hm.slice(0, 2)), Number(hm.slice(3, 5)));
const day = (iso: string) => zurichDate(new Date(iso)).map((n) => String(n).padStart(2, '0')).join('-');
const med = (o: Partial<Parameters<typeof supply>[0]> & { counted_at: Date }) => ({ tablets_on_hand: 9, tablets_per_day: 1, dose_schema: '1-0-0', pause_weekdays: [], ...o });

describe('Vorrats-Engine (rein rechnerisch)', () => {
  test('Zeitzone: Winter UTC+1, Sommer UTC+2, Tag der Umstellung', () => {
    assert.equal(at('2026-12-07', '08:00').toISOString(), '2026-12-07T07:00:00.000Z');
    assert.equal(at('2026-07-07', '08:00').toISOString(), '2026-07-07T06:00:00.000Z');
    assert.equal(at('2026-03-29', '08:00').toISOString(), '2026-03-29T06:00:00.000Z', 'Sommerzeit ab 29.03. 02:00');
    assert.equal(at('2026-10-25', '08:00').toISOString(), '2026-10-25T07:00:00.000Z', 'Winterzeit ab 25.10. 03:00');
  });

  test('1-0-0, abends gezählt: 9 Tabletten reichen bis und mit Mi 16.12.', () => {
    const s = supply(med({ counted_at: at('2026-12-07', '21:00') }), at('2026-12-07', '21:00'));
    assert.equal(s.tabletsLeft, 9);
    assert.equal(s.days, 9);
    assert.equal(day(s.until), '2026-12-16');
    assert.equal(day(s.emptyOn), '2026-12-17');
    assert.equal(s.uncertaintyDays, 0);
  });

  test('frühmorgens gezählt: die heutige Dosis steht noch an und zählt mit', () => {
    const s = supply(med({ counted_at: at('2026-12-07', '07:00') }), at('2026-12-07', '07:30'));
    assert.equal(s.days, 9);
    assert.equal(day(s.until), '2026-12-15');
    assert.equal(s.tabletsLeft, 9);
  });

  test('Verbrauch seit der Zählung: drei Tage später 6 Tabletten, gleiches Enddatum', () => {
    const s = supply(med({ counted_at: at('2026-12-07', '21:00') }), at('2026-12-10', '21:00'));
    assert.equal(s.tabletsLeft, 6);
    assert.equal(s.days, 6);
    assert.equal(day(s.until), '2026-12-16');
  });

  test('zweite Tagesdosis (1-1-0): zwischen Morgen- und Mittagsdosis richtig gerechnet', () => {
    const m = med({ tablets_on_hand: 10, tablets_per_day: 2, dose_schema: '1-1-0', counted_at: at('2026-12-07', '21:00') });
    const s = supply(m, at('2026-12-08', '10:00'));
    assert.equal(s.tabletsLeft, 9, 'Morgendosis genommen');
    assert.equal(day(s.until), '2026-12-12');
    assert.equal(s.days, 5, 'heute Mittag noch gedeckt, bis Sa');
    const four = supply(med({ tablets_on_hand: 4, tablets_per_day: 2, dose_schema: '1-0-0-1', counted_at: at('2026-12-07', '21:00') }), at('2026-12-07', '21:00'));
    // Mo 22 Uhr, Di 8 + 22 Uhr, Mi 8 Uhr; Mi 22 Uhr fehlt → voll gedeckt bis Di, leer ab Mi.
    assert.equal(day(four.until), '2026-12-08');
    assert.equal(day(four.emptyOn), '2026-12-09');
  });

  test('Pausentage (Wochenende ohne): Sa/So verbrauchen nichts, Vorrat reicht länger', () => {
    // Fr 11.12. abends 5 Tabletten: Mo–Fr 14.–18.12., Wochenende 19./20.12. ohne → reicht bis So 20.12.
    const s = supply(med({ tablets_on_hand: 5, pause_weekdays: [0, 6], counted_at: at('2026-12-11', '21:00') }), at('2026-12-11', '21:00'));
    assert.equal(day(s.until), '2026-12-20');
    assert.equal(day(s.emptyOn), '2026-12-21');
    assert.equal(s.days, 9);
    const without = supply(med({ tablets_on_hand: 5, counted_at: at('2026-12-11', '21:00') }), at('2026-12-11', '21:00'));
    assert.equal(without.days, 5);
  });

  test('leer und Lücke in der Vergangenheit: nie negativ', () => {
    const empty = supply(med({ tablets_on_hand: 0, counted_at: at('2026-12-07', '21:00') }), at('2026-12-07', '21:00'));
    assert.equal(empty.days, 0);
    assert.equal(day(empty.emptyOn), '2026-12-08');
    const gap = supply(med({ tablets_on_hand: 3, counted_at: at('2026-11-27', '21:00') }), at('2026-12-07', '21:00'));
    assert.equal(gap.tabletsLeft, 0);
    assert.equal(gap.days, 0);
  });

  test('Zeitumstellung im Zeitraum: kein Tag doppelt oder verloren', () => {
    const s = supply(med({ tablets_on_hand: 3, counted_at: at('2026-03-28', '21:00') }), at('2026-03-28', '21:00'));
    assert.equal(day(s.until), '2026-03-31');
    assert.equal(s.days, 3);
  });

  test('ehrliche Unsicherheit und wöchentliche Mini-Frage', () => {
    const base = { tablets_on_hand: 60, counted_at: at('2026-12-01', '21:00') };
    assert.deepEqual([supply(med(base), at('2026-12-01', '22:00')).uncertaintyDays, supply(med(base), at('2026-12-01', '22:00')).checkDue], [0, false]);
    assert.deepEqual([supply(med(base), at('2026-12-08', '22:00')).uncertaintyDays, supply(med(base), at('2026-12-08', '22:00')).checkDue], [1, true]);
    assert.equal(supply(med(base), at('2026-12-22', '22:00')).uncertaintyDays, 3);
    assert.equal(supply(med(base), at('2027-01-30', '22:00')).uncertaintyDays, 3, 'höchstens 3 Tage');
  });

  test('unbekanntes Schema fällt auf Tagesmenge morgens zurück', () => {
    const s = supply({ tablets_on_hand: 4, tablets_per_day: 2, counted_at: at('2026-12-07', '21:00') }, at('2026-12-07', '21:00'));
    assert.equal(s.days, 2);
  });
});

describe('Vorrats-Engine über die API', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let P: Record<string, string>;
  before(async () => {
    await seed(); app = await buildApp();
    const a = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca, birthYear: 1991, deviceName: 'T', pin: '482913' }, remoteAddress: '10.88.0.1' });
    P = { authorization: `Bearer ${a.json().token}` };
  });
  after(async () => { await app.close(); await pool.end(); });

  test('Heute-Karte: Enddatum, Unsicherheit, Mini-Frage erst nach 7 Tagen', async () => {
    let h = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    assert.equal(h.supplyDays, 9);
    assert.equal(h.supplyUncertainDays, 0);
    assert.equal(h.supplyCheck.due, false);
    await pool.query(`update medication set counted_at = now() - interval '8 days', tablets_on_hand = tablets_on_hand + 8 where patient_id = (select id from patient where ref = 'P-1001')`);
    h = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    assert.equal(h.supplyCheck.due, true);
    assert.equal(h.supplyUncertainDays, 1);
    assert.equal(h.supplyCheck.tablets, h.medication.tabletsLeft);
  });

  test('«Stimmt es noch?» → Ja: berechneter Bestand gilt als gezählt, Frage verschwindet', async () => {
    const before = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    const r = await app.inject({ method: 'POST', url: '/api/patient/supply/confirm', headers: P });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json().tabletsLeft, before.medication.tabletsLeft);
    const h = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    assert.equal(h.supplyCheck.due, false);
    assert.equal(h.supplyUncertainDays, 0);
    assert.equal(h.supplyDays, before.supplyDays);
    assert.ok(await one(`select 1 from audit_log where action = 'supply.confirmed'`));
  });

  test('Korrigieren setzt den Bestand und das Enddatum neu', async () => {
    await app.inject({ method: 'POST', url: '/api/patient/supply', headers: P, payload: { tabletsLeft: 3 } });
    const h = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    assert.equal(h.medication.tabletsLeft, 3);
    assert.ok(h.supplyDays === 3 || h.supplyDays === 4, String(h.supplyDays)); // je nach Tageszeit des Testlaufs
  });

  test('Wochenende ohne (Marc): Pausentage werden mitgerechnet', async () => {
    const m = await one(`select m.* from medication m join patient p on p.id = m.patient_id where p.ref = 'P-1005'`);
    assert.deepEqual(m.pause_weekdays, [0, 6]);
    assert.ok(supply(m).days >= 5);
    await assert.rejects(pool.query(`update medication set pause_weekdays = '{0,1,2,3,4,5,6}' where id = $1`, [m.id]), /check/i);
  });
});
