// Leitungs-Kennzahlen («Nie wieder leer», Kapitel 05 «Steuern mit einer Zahl» und Kapitel 08).
// Nordstern: Anteil Patiententage mit Medikament (Proportion of Days Covered, PDC), Ziel über 95 %.
// Nur Zahlen, keine Namen.
import { q } from './db.js';
import { median } from './forecast.js';

const DAY = 86_400_000;
export type Fill = { at: number; days: number };

/**
 * PDC einer Person im Fenster [from, to): Bezüge mit Übertrag (überlappende Bezüge werden nach hinten geschoben).
 * Beobachtet wird ab dem ersten Bezug (früher wissen wir nichts). Liefert gedeckte und beobachtete Tage.
 */
export function pdc(fills: Fill[], from: number, to: number): { covered: number; observed: number } {
  const sorted = [...fills].sort((a, b) => a.at - b.at);
  if (!sorted.length) return { covered: 0, observed: 0 };
  const start = Math.max(from, dayStart(sorted[0].at));
  if (start >= to) return { covered: 0, observed: 0 };
  const covered = new Set<number>();
  let cursor = -Infinity;
  for (const f of sorted) {
    const s = Math.max(dayStart(f.at), cursor);
    for (let i = 0; i < f.days; i++) {
      const d = s + i * DAY;
      if (d >= start && d < to) covered.add(d);
    }
    cursor = s + f.days * DAY;
  }
  return { covered: covered.size, observed: Math.round((to - start) / DAY) };
}
const dayStart = (t: number) => Math.floor(t / DAY) * DAY;

/** Bezüge (auch Teilbezüge): erhaltene Monate, beim ersten plus Restvorrat beim Abholen (Näherung aus dem Vorrat bei der Bestellung). */
async function fillsByPatient(): Promise<Map<string, Fill[]>> {
  const rows = await q<{ patient_id: string; at: string; created_at: string; months: number; supply_days_at_order: number; first: boolean }>(
    `select d.patient_id, d.at, d.months, o.created_at, o.supply_days_at_order, row_number() over (partition by d.order_id order by d.at) = 1 as first
       from dispense d join rx_order o on o.id = d.order_id`);
  const by = new Map<string, Fill[]>();
  for (const r of rows) {
    const picked = new Date(r.at).getTime();
    const carry = !r.first ? 0 : Math.max(0, r.supply_days_at_order - Math.round((picked - new Date(r.created_at).getTime()) / DAY));
    by.set(r.patient_id, [...(by.get(r.patient_id) ?? []), { at: picked, days: r.months * 30 + carry }]);
  }
  return by;
}

export async function practicePdc(days: number, now = Date.now()) {
  const to = dayStart(now) + DAY;
  const from = to - days * DAY;
  let covered = 0, observed = 0, patients = 0;
  for (const fills of (await fillsByPatient()).values()) {
    const r = pdc(fills, from, to);
    if (!r.observed) continue;
    covered += r.covered; observed += r.observed; patients++;
  }
  return { days, pdc: observed ? covered / observed : null, gapDays: observed - covered, patients };
}

export async function kpis(now = Date.now()) {
  const [pdc30, pdc90] = await Promise.all([practicePdc(30, now), practicePdc(90, now)]);
  // Durchlaufzeit: gesendet → eingetroffen (Median, letzte 90 Tage)
  const tp = await q<{ h: number }>(`select extract(epoch from e2.at - e1.at) / 3600 h
      from (select order_id, min(at) at from order_event where to_state = 'GESENDET' group by order_id) e1
      join (select order_id, min(at) at from order_event where to_state = 'EINGETROFFEN' group by order_id) e2 using (order_id)
     where e2.at > now() - interval '90 days'`);
  const [ap] = await q<{ total: number; auto: number }>(`select count(*)::int total, count(*) filter (where o.autopilot)::int auto
      from rx_order o where exists (select 1 from order_event e where e.order_id = o.id and e.to_state = 'GESENDET' and e.at > now() - interval '90 days')`);
  const emergencies = await q<{ ym: string; n: number }>(`select to_char(created_at at time zone 'Europe/Zurich', 'YYYY-MM') ym, count(*)::int n
      from rx_order where flags ? 'NOTFALL' and created_at > date_trunc('month', now()) - interval '5 months' group by 1 order by 1`);
  const routine = await q<{ ms: number }>(`select decision_ms ms from rx_order where decision_lane = 'ROUTINE' and decision_ms is not null and decided_at > now() - interval '90 days'`);
  const atOrder = await q<{ d: number }>(`select supply_days_at_order d from rx_order o where status not in ('VORBEREITET','ZURUECKGEZOGEN','VERFALLEN') and created_at > now() - interval '90 days'`);
  const round1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);
  // Monate der letzten 6 Monate, auch ohne Notfall (0 statt Lücke in der Tabelle)
  const months: string[] = [];
  const d = new Date(now);
  for (let i = 5; i >= 0; i--) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
    months.push(m.toISOString().slice(0, 7));
  }
  return {
    northStar: { pdc30: pdc30.pdc, pdc90: pdc90.pdc, gapDays30: pdc30.gapDays, patients: pdc30.patients, target: 0.95 },
    throughputHours: { median: round1(median(tp.map((r) => Number(r.h)))), samples: tp.length },
    autopilotShare: { share: ap.total ? ap.auto / ap.total : null, auto: ap.auto, total: ap.total },
    emergenciesPerMonth: months.map((m) => ({ month: m, n: emergencies.find((e) => e.ym === m)?.n ?? 0 })),
    routineDecisionSeconds: { median: round1(median(routine.map((r) => r.ms / 1000))), samples: routine.length, target: 15 },
    supplyDaysAtOrder: { median: median(atOrder.map((r) => r.d)), samples: atOrder.length, target: [7, 12] },
  };
}
