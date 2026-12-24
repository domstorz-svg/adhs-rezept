// Setzt die Datenbank auf die Demo-Daten zurück. Alle Personen sind erfunden.
import { randomUUID } from 'node:crypto';
import { pool, q, tx } from './db.js';
import { ctx } from './fields.js';
import { migrate } from './migrate.js';
import { config } from './config.js';
import { encJson, encrypt, sha256 } from './crypto.js';
import { audit } from './audit.js';
import { hashPassword, normCode } from './routes/staff.js';
import { DAY } from './domain.js';
import { logEvent, type State } from './orderState.js';

export const DEMO_PASSWORD = 'Demo-Praxis-2026';
export const DEMO_CODES = { luca: 'DEMO-LUCA', elena: 'DEMO-ELENA' };

export async function seed() {
  if (!config.demoMode) throw new Error('Seed nur im Demo-Modus erlaubt (DEMO_MODE)');
  await pool.query('drop schema public cascade; create schema public;');
  await migrate();
  const ago = (d: number) => new Date(Date.now() - d * DAY);
  const pw = await hashPassword(DEMO_PASSWORD);

  await tx(async (c) => {
    await c.query(`select set_config('app.seed', 'on', true)`); // erlaubt Bestellungen mit Verlauf
    const site = async (n: string) => (await q('insert into site (name) values ($1) returning id', [n], c))[0].id;
    const A = await site('Standort A'), B = await site('Standort B'), C = await site('Standort C');
    const pharm = async (n: string, city: string) => (await q('insert into pharmacy (name, city, hin_address) values ($1,$2,$3) returning id', [n, city, `apotheke-${city.toLowerCase()}@demo.example`], c))[0].id;
    const see = await pharm('Apotheke am See', 'Seedorf'), bahnhof = await pharm('Bahnhof-Apotheke', 'Bahnhofstadt'), dorf = await pharm('Dorf-Apotheke', 'Dorfen'), seestr = await pharm('Apotheke Seestrasse', 'Seestadt'), rot = await pharm('Rotpunkt Apotheke', 'Rotstadt');

    const staff = async (email: string, name: string, role: string, ...sites: string[]) => {
      const id = (await q('insert into staff_user (email, display_name, role, password_hash) values ($1,$2,$3,$4) returning id', [email, name, role, pw], c))[0].id;
      for (const s of sites) await c.query('insert into staff_user_site (user_id, site_id) values ($1,$2)', [id, s]);
      return id;
    };
    const keller = await staff('keller@demo.example', 'Dr. med. A. Keller', 'ARZT', A);
    const huber = await staff('huber@demo.example', 'Dr. med. M. Huber', 'ARZT', B);
    await staff('brunner@demo.example', 'S. Brunner', 'MPA', A);
    // MPA sehen nur ihren Standort, daher je eine pro Standort.
    await staff('rossi@demo.example', 'T. Rossi', 'MPA', B);
    await staff('graf@demo.example', 'L. Graf', 'MPA', C);
    // Springerin: arbeitet an zwei Standorten.
    await staff('weber@demo.example', 'N. Weber', 'MPA', B, C);
    await staff('leitung@demo.example', 'R. Meier', 'LEITUNG');
    await staff('admin@demo.example', 'IT-Admin', 'ADMIN');

    let ref = 1000;
    const patient = async (o: { name: string; born: number; site: string; pharmacy: string; doctor: string; med: string; dose: string; supply: number; control: number; streak: number; code?: string; pauses?: number[]; countedDaysAgo?: number; before?: number }) => {
      const tpd = o.dose.split('-').reduce((s, x) => s + Number(x), 0);
      const id = randomUUID();
      const p = (await q(
        `insert into patient (id, ref, name_enc, birth_year_enc, site_id, pharmacy_id, doctor_id, last_control_at, supply_ok_since, activation_code_hash, activation_expires_at, covered_days_before)
         values ($12,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
        [`P-${++ref}`, encrypt(o.name, ctx.patientName(id)), encrypt(String(o.born), ctx.birthYear(id)), o.site, o.pharmacy, o.doctor, ago(o.control), ago(o.streak), o.code ? sha256(normCode(o.code)) : null, o.code ? new Date(Date.now() + 60 * DAY) : null, o.before ?? 0, id], c))[0].id;
      // Zuletzt gezählt vor countedDaysAgo Tagen: Bestand so, dass heute «supply» Tage übrig sind.
      const ago_ = o.countedDaysAgo ?? 0;
      const medEnc = encrypt(o.med, ctx.medication(p));
      const m = (await q('insert into medication (patient_id, name_enc, dose_schema, tablets_per_day, tablets_on_hand, pause_weekdays, counted_at) values ($1,$2,$3,$4,$5,$6,$7) returning id', [p, medEnc, o.dose, tpd, (o.supply + ago_) * tpd, o.pauses ?? [], ago(ago_)], c))[0].id;
      return { p, m, med: medEnc, dose: o.dose };
    };
    const luca = await patient({ name: 'Luca M.', born: 1991, site: A, pharmacy: see, doctor: keller, med: 'Methylphenidat ret. 36 mg', dose: '1-0-0', supply: 9, control: 74, streak: 214, code: DEMO_CODES.luca });
    const nina = await patient({ name: 'Nina R.', born: 1987, site: A, pharmacy: bahnhof, doctor: keller, med: 'Lisdexamfetamin 50 mg', dose: '1-0-0', supply: 3, control: 41, streak: 120, before: 300 }); // hatte vor 4 Monaten eine Lücke: «Neuer Abschnitt»
    const jonas = await patient({ name: 'Jonas B.', born: 1999, site: B, pharmacy: dorf, doctor: keller, med: 'Methylphenidat 10 mg', dose: '1-1-0', supply: 6, control: 400, streak: 60 }); // Kontrolle über 12 Monate: Stopp
    const sara = await patient({ name: 'Sara K.', born: 1979, site: C, pharmacy: seestr, doctor: keller, med: 'Methylphenidat ret. 54 mg', dose: '1-0-0', supply: 12, control: 28, streak: 400 });
    const marc = await patient({ name: 'Marc T.', born: 1994, site: A, pharmacy: see, doctor: keller, med: 'Lisdexamfetamin 30 mg', dose: '1-0-0', supply: 5, control: 88, streak: 95, pauses: [0, 6] }); // Wochenende ohne
    await patient({ name: 'Elena F.', born: 2001, site: B, pharmacy: rot, doctor: huber, med: 'Methylphenidat ret. 27 mg', dose: '1-0-0', supply: 20, control: 205, streak: 30, code: DEMO_CODES.elena, countedDaysAgo: 8 }); // zeigt «Stimmt es noch?»

    // Zwei Routine-Fälle für den Routine-Stapel: gleiches Medikament wie zuletzt, Check-in unauffällig, Kontrolle nicht fällig.
    const tim = await patient({ name: 'Tim W.', born: 1989, site: A, pharmacy: see, doctor: keller, med: 'Methylphenidat ret. 18 mg', dose: '1-0-0', supply: 9, control: 60, streak: 300 });
    // Droht Lücke: 2 Tage Vorrat, keine Bestellung, keine App → die MPA ruft an.
    await patient({ name: 'Ben K.', born: 1985, site: A, pharmacy: see, doctor: keller, med: 'Methylphenidat ret. 27 mg', dose: '1-0-0', supply: 2, control: 90, streak: 120 });
    const lea = await patient({ name: 'Lea H.', born: 1996, site: A, pharmacy: bahnhof, doctor: keller, med: 'Lisdexamfetamin 40 mg', dose: '1-0-0', supply: 11, control: 30, streak: 150 });

    const order = async (x: { no: number; pt: any; at: number; status: State; checkin: object; months: number; supplyAt: number; decided?: number; form?: string; shipped?: number; ready?: number; picked?: number; flags?: string[] }) => {
      await c.query(
        `insert into rx_order (no, patient_id, medication_id, medication_name_enc, dose_schema, months, approved_months, status, checkin_enc, flags, supply_days_at_order, created_at, updated_at, decided_by, decided_at, rx_form_no, shipped_at, ready_at, picked_up_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12,$13,$14,$15,$16,$17,$18) returning id`,
        [x.no, x.pt.p, x.pt.m, x.pt.med, x.pt.dose, x.months, x.decided !== undefined ? x.months : null, x.status, encJson(x.checkin, ctx.checkin(x.pt.p)), JSON.stringify(x.flags ?? []), x.supplyAt, ago(x.at),
          x.decided !== undefined ? keller : null, x.decided !== undefined ? ago(x.decided) : null, x.form ?? null, x.shipped !== undefined ? ago(x.shipped) : null, x.ready !== undefined ? ago(x.ready) : null, x.picked !== undefined ? ago(x.picked) : null]);
      // Verlauf als Ereignisse (gleiche Quelle wie die Statusleiste der App).
      const { id } = (await q('select id from rx_order where no = $1', [x.no], c))[0];
      const P = { type: 'PATIENT' as const, id: x.pt.p, label: 'Patient' };
      const K = { type: 'STAFF' as const, id: keller, label: 'Dr. med. A. Keller (Ärztin/Arzt)' };
      const M = { type: 'STAFF' as const, label: 'MPA (Demo)' };
      const steps: [State, typeof P | typeof K | typeof M, string, number | undefined][] = [
        ['GESENDET', P, 'Bestellung aus der App', x.at],
        ['FREIGEGEBEN', K, 'Ärztliche Freigabe', x.decided],
        ['GEDRUCKT', M, 'Formular gedruckt', x.shipped !== undefined ? x.shipped + 0.1 : undefined],
        ['UNTERSCHRIEBEN', K, 'Original von der Ärztin unterschrieben', x.shipped !== undefined ? x.shipped + 0.05 : undefined],
        ['VERSENDET', M, 'Original an die Apotheke', x.shipped],
        ['EINGETROFFEN', { type: 'PHARMACY', label: 'Apotheke' } as any, 'Apotheke meldet: eingetroffen', x.ready],
        ['ABGEGEBEN', P, 'Patient hat abgeholt', x.picked],
      ];
      if (x.picked !== undefined) await c.query('insert into dispense (patient_id, order_id, months, at) values ($1,$2,$3,$4)', [x.pt.p, id, x.months, ago(x.picked)]);
      let prev: State | null = null;
      for (const [to, actor, reason, d] of steps) {
        if (d === undefined) break;
        await logEvent(c, id, prev, to, actor, reason, ago(d));
        prev = to;
      }
    };
    const good = { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut' };
    // Verlauf (abgeschlossen)
    await order({ no: 2011, pt: luca, at: 34, status: 'ABGEGEBEN', checkin: good, months: 1, supplyAt: 8, decided: 33.8, form: 'ZH 0481 2201', shipped: 33.5, ready: 32, picked: 31 });
    await order({ no: 2019, pt: sara, at: 95, status: 'ABGEGEBEN', checkin: good, months: 3, supplyAt: 9, decided: 94.7, form: 'ZH 0481 2222', shipped: 94, ready: 92, picked: 91 });
    await order({ no: 2024, pt: nina, at: 30, status: 'ABGEGEBEN', checkin: good, months: 1, supplyAt: 6, decided: 29.9, form: 'ZH 0481 2240', shipped: 29.5, ready: 28, picked: 27 });
    await order({ no: 2027, pt: marc, at: 27, status: 'ABGEGEBEN', checkin: good, months: 1, supplyAt: 4, decided: 26.5, form: 'ZH 0481 2251', shipped: 26, ready: 25, picked: 25 });
    // Offen
    await order({ no: 2036, pt: sara, at: 1.2, status: 'FREIGEGEBEN', checkin: good, months: 3, supplyAt: 13, decided: 1.1 });
    await order({ no: 2038, pt: nina, at: 0.1, status: 'GESENDET', checkin: good, months: 1, supplyAt: 3 });
    await order({ no: 2039, pt: jonas, at: 0.4, status: 'GESENDET', checkin: { Wirkung: 'mittel', Nebenwirkungen: 'weniger Appetit', Schlaf: 'mittel' }, months: 1, supplyAt: 6 });
    await order({ no: 2040, pt: marc, at: 0.9, status: 'GESENDET', checkin: good, months: 3, supplyAt: 6 });
    await order({ no: 2030, pt: tim, at: 31, status: 'ABGEGEBEN', checkin: good, months: 1, supplyAt: 9, decided: 30.9, form: 'ZH 0481 2262', shipped: 30.5, ready: 29, picked: 29 });
    await order({ no: 2031, pt: lea, at: 29, status: 'ABGEGEBEN', checkin: good, months: 1, supplyAt: 11, decided: 28.9, form: 'ZH 0481 2263', shipped: 28.5, ready: 27, picked: 27 });
    await order({ no: 2041, pt: tim, at: 0.3, status: 'GESENDET', checkin: good, months: 1, supplyAt: 9 });
    await order({ no: 2042, pt: lea, at: 0.2, status: 'GESENDET', checkin: good, months: 1, supplyAt: 11 });
    await c.query(`select setval('order_no', 2042)`);

    // Freie Video-Kontrollen der nächsten zwei Wochen (Schweizer Zeit = UTC+1)
    for (const doc of [keller, huber]) {
      for (let d = 1; d <= 14; d++) {
        const day = new Date(Date.now() + d * DAY);
        if ([0, 6].includes(day.getUTCDay())) continue;
        for (const [h, m] of [[6, 30], [11, 15], [16, 0]]) {
          const at = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, m));
          await c.query('insert into appointment_slot (doctor_id, starts_at) values ($1,$2)', [doc, at]);
        }
      }
    }

    const msg = async (pt: any, fromPatient: boolean, body: string, at: number, read: boolean) =>
      c.query('insert into message (patient_id, from_patient, staff_id, body_enc, created_at, read_at) values ($1,$2,$3,$4,$5,$6)', [pt.p, fromPatient, fromPatient ? null : keller, encrypt(body, ctx.message(pt.p)), ago(at), read ? ago(at) : null]);
    await msg(luca, false, 'Dein Bericht für die Versicherung liegt in der Praxis bereit.', 12, true);
    await msg(nina, true, 'Kann das Rezept diesmal an die Bahnhof-Apotheke gehen? Ich arbeite jetzt dort in der Nähe.', 0.2, false);

    const sys = { type: 'SYSTEM' as const, label: 'Demo-Daten' };
    await audit(c, sys, 'demo.seeded', null, null, { note: 'Erfundene Beispieldaten, keine echten Patienten' });
  });
}

if (process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js')) {
  await seed();
  console.log(`Demo-Daten geladen. Passwort für alle Praxis-Konten: ${DEMO_PASSWORD}. App-Codes: ${Object.values(DEMO_CODES).join(', ')}`);
  await pool.end();
}
