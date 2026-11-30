// Vorrats-Engine mit Zufallsfällen (fast-check): Tausende Kombinationen aus Datum (inkl. Zeitumstellung), Dosierschema,
// Pausentagen, Bestand und Uhrzeit. Ein Rechenfehler hier führt direkt zu einer Versorgungslücke.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { SLOT_HOURS, supply, zurichDate, zurichTime, type MedInput } from '../src/supply.js';

const DAY = 86_400_000;
const RUNS = { numRuns: 400 };

// Tage rund um beide Zeitumstellungen 2026 sind besonders wahrscheinlich, der Rest verteilt über zwei Jahre.
const dateArb = fc.oneof(
  { weight: 1, arbitrary: fc.record({ y: fc.constant(2026), m: fc.constant(3), d: fc.integer({ min: 24, max: 31 }) }) },
  { weight: 1, arbitrary: fc.record({ y: fc.constant(2026), m: fc.constant(10), d: fc.integer({ min: 20, max: 31 }) }) },
  { weight: 3, arbitrary: fc.record({ y: fc.integer({ min: 2026, max: 2027 }), m: fc.integer({ min: 1, max: 12 }), d: fc.integer({ min: 1, max: 28 }) }) },
);
const schemaArb = fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 3, maxLength: 4 })
  .filter((s) => s.some((x) => x > 0)).map((s) => s.join('-'));
const pauseArb = fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { maxLength: 3 });

const perDayOf = (schema: string) => schema.split('-').map(Number).reduce((a, b) => a + b, 0);
const med = (o: { schema: string; stock: number; counted: Date; pauses?: number[] }): MedInput => ({
  tablets_on_hand: o.stock, tablets_per_day: perDayOf(o.schema), dose_schema: o.schema, counted_at: o.counted, pause_weekdays: o.pauses ?? [],
});

describe('Vorrats-Engine: Eigenschaften', () => {
  test('nie negativ, nie mehr als gezählt', () => {
    fc.assert(fc.property(dateArb, schemaArb, pauseArb, fc.integer({ min: 0, max: 300 }), fc.integer({ min: 0, max: 60 * 24 }), fc.integer({ min: 0, max: 23 }),
      ({ y, m, d }, schema, pauses, stock, minutesLater, hour) => {
        const counted = zurichTime(y, m, d, hour);
        const s = supply(med({ schema, stock, counted, pauses }), counted.getTime() + minutesLater * 60_000);
        assert.ok(s.tabletsLeft >= 0 && s.tabletsLeft <= stock);
        assert.ok(s.days >= 0);
        assert.ok(new Date(s.emptyOn) > new Date(s.until), 'leer erst nach dem letzten gedeckten Tag');
      }), RUNS);
  });

  test('ohne Pausen, abends gezählt: Tage = Bestand / Tagesmenge, auch über die Zeitumstellung', () => {
    fc.assert(fc.property(dateArb, schemaArb, fc.integer({ min: 0, max: 200 }), ({ y, m, d }, schema, stock) => {
      const counted = zurichTime(y, m, d, 23, 30); // nach allen Einnahmen des Tages
      const s = supply(med({ schema, stock, counted }), counted);
      assert.equal(s.days, Math.floor(stock / perDayOf(schema)), `${schema}, ${stock} Tabletten, ${y}-${m}-${d}`);
      assert.equal(s.tabletsLeft, stock);
    }), RUNS);
  });

  test('die Zeit läuft nur in eine Richtung: Bestand sinkt, Leer-Datum bleibt', () => {
    fc.assert(fc.property(dateArb, schemaArb, pauseArb, fc.integer({ min: 1, max: 120 }), fc.integer({ min: 0, max: 40 * 24 }), fc.integer({ min: 0, max: 40 * 24 }),
      ({ y, m, d }, schema, pauses, stock, h1, h2) => {
        const counted = zurichTime(y, m, d, 23, 30);
        const [a, b] = [Math.min(h1, h2), Math.max(h1, h2)].map((h) => counted.getTime() + h * 3_600_000);
        const s1 = supply(med({ schema, stock, counted, pauses }), a);
        const s2 = supply(med({ schema, stock, counted, pauses }), b);
        assert.ok(s2.tabletsLeft <= s1.tabletsLeft);
        if (b < new Date(s1.emptyOn).getTime() - DAY) assert.equal(s2.emptyOn, s1.emptyOn, 'Prognose hängt nicht vom Zeitpunkt der Abfrage ab');
      }), RUNS);
  });

  test('mehr Tabletten reichen nie weniger lang, mit Pausentagen nie früher leer', () => {
    fc.assert(fc.property(dateArb, schemaArb, pauseArb, fc.integer({ min: 0, max: 150 }), fc.integer({ min: 1, max: 30 }), fc.integer({ min: 0, max: 23 }),
      ({ y, m, d }, schema, pauses, stock, extra, hour) => {
        const counted = zurichTime(y, m, d, hour);
        const base = supply(med({ schema, stock, counted }), counted);
        assert.ok(supply(med({ schema, stock: stock + extra, counted }), counted).days >= base.days);
        // Mit Pausentagen reicht der Vorrat bis mindestens zum selben Tag. («days» kann am Pausentag selbst kleiner sein,
        // weil heute nur zählt, wenn heute noch eine Einnahme ansteht.)
        assert.ok(supply(med({ schema, stock, counted, pauses }), counted).emptyOn >= base.emptyOn);
      }), RUNS);
  });

  test('Verbrauch = Anzahl Einnahmen seit der Zählung (bei genügend Bestand)', () => {
    fc.assert(fc.property(dateArb, schemaArb, pauseArb, fc.integer({ min: 0, max: 20 * 24 }), ({ y, m, d }, schema, pauses, hoursLater) => {
      const counted = zurichTime(y, m, d, 6); // vor der ersten Einnahme
      const now = counted.getTime() + hoursLater * 3_600_000;
      const slots = schema.split('-').map(Number);
      let expected = 0;
      for (let t = counted.getTime() - DAY; t <= now + DAY; t += DAY) {
        const [yy, mm, dd] = zurichDate(t);
        const wd = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
        if (pauses.includes(wd)) continue;
        slots.forEach((n, i) => { const at = zurichTime(yy, mm, dd, SLOT_HOURS[i]).getTime(); if (n && at > counted.getTime() && at <= now) expected += n; });
      }
      const stock = 1000;
      assert.equal(supply(med({ schema, stock, counted, pauses }), now).tabletsLeft, stock - expected);
    }), RUNS);
  });
});
