// Bestellkern als Zustandsmaschine («Nie wieder leer», Baustein 1).
// Jeder Statuswechsel läuft über transition(): prüft den Übergang, schreibt ein Ereignis (Person, Zeit, Grund)
// und einen Eintrag in die Hash-Kette des Protokolls. Die Datenbank prüft dieselbe Tabelle per Trigger nochmals.
import { audit, type Actor } from './audit.js';
import { one, q, type Q } from './db.js';
import { HttpError } from './http.js';
import { orderNo } from './domain.js';
import { cancelPending, notifyStatus } from './reminders.js';

/** Statuswechsel, die der Patient per (neutralem) Push erfährt: Handlung nötig oder Sorge genommen. */
const PUSH_ON: readonly string[] = ['FREIGEGEBEN', 'KONTROLLE', 'EINGETROFFEN', 'ABGELEHNT'];

export const STATES = [
  'VORBEREITET', 'GESENDET', 'KONTROLLE', 'FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET',
  'EINGETROFFEN', 'ABGEGEBEN', 'ABGELEHNT', 'ZURUECKGEZOGEN', 'VERFALLEN',
] as const;
export type State = (typeof STATES)[number];

export const TRANSITIONS: Record<State, readonly State[]> = {
  VORBEREITET: ['GESENDET', 'ZURUECKGEZOGEN', 'VERFALLEN'],
  GESENDET: ['KONTROLLE', 'FREIGEGEBEN', 'ABGELEHNT', 'ZURUECKGEZOGEN'],
  KONTROLLE: ['GESENDET', 'ABGELEHNT', 'ZURUECKGEZOGEN', 'VERFALLEN'],
  FREIGEGEBEN: ['GEDRUCKT'],
  GEDRUCKT: ['UNTERSCHRIEBEN'],
  UNTERSCHRIEBEN: ['VERSENDET'],
  VERSENDET: ['EINGETROFFEN'],
  EINGETROFFEN: ['ABGEGEBEN'],
  ABGEGEBEN: [],
  ABGELEHNT: [],
  ZURUECKGEZOGEN: [],
  VERFALLEN: [],
};

/** Offen = noch nicht abgeschlossen. Höchstens eine offene Bestellung pro Patient (DB-Index one_open_order). */
export const OPEN_STATES: readonly State[] = ['VORBEREITET', 'GESENDET', 'KONTROLLE', 'FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET', 'EINGETROFFEN'];
export const FINAL_STATES: readonly State[] = STATES.filter((s) => TRANSITIONS[s].length === 0);
/** Zwischen Freigabe und Apotheke: Arbeit der MPA. */
export const SHIPPING_STATES: readonly State[] = ['FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET'];

export const canTransition = (from: State, to: State) => TRANSITIONS[from].includes(to);

/** Spalten, die ein Übergang zusätzlich setzen darf (Werte als Parameter, Namen nur aus dieser Liste). */
const SETTABLE = ['decision_ms', 'decision_lane', 'approved_months', 'decided_by', 'decided_at', 'reject_reason_enc', 'rx_form_no', 'shipped_by', 'shipped_at', 'ready_at', 'picked_up_at', 'printed_by', 'printed_at', 'signed_by', 'signed_at', 'flags'] as const;
type Settable = (typeof SETTABLE)[number];

export type TransitionOpts = {
  /** Kurzer Grund ohne Gesundheitsdaten, z. B. «Ärztliche Freigabe». */
  reason: string;
  /** Name des Protokolleintrags; Standard order.<zustand>. */
  action?: string;
  /** Zusätzliche Protokoll-Details (ohne Gesundheitsdaten im Klartext). */
  details?: Record<string, unknown>;
  set?: Partial<Record<Settable, unknown>>;
  ip?: string;
};

/** Führt einen Übergang aus. Muss in einer Transaktion laufen. Ungültige Übergänge werfen 409 (INVALID_TRANSITION). */
export async function transition(c: Q, orderId: string, to: State, actor: Actor, opts: TransitionOpts) {
  const o = await one<{ id: string; no: number; status: State }>('select id, no, status from rx_order where id = $1 for update', [orderId], c);
  if (!o) throw new HttpError(404, 'Bestellung nicht gefunden');
  if (!canTransition(o.status, to)) {
    throw new HttpError(409, `Nicht möglich: Die Bestellung ist «${label[o.status]}» und kann nicht zu «${label[to]}» wechseln.`, 'INVALID_TRANSITION');
  }
  const set = { ...(opts.set ?? {}) } as Record<string, unknown>;
  for (const k of Object.keys(set)) if (!(SETTABLE as readonly string[]).includes(k)) throw new Error(`Spalte ${k} nicht erlaubt`);
  const cols = Object.keys(set);
  const final = FINAL_STATES.includes(to);
  await c.query(
    `update rx_order set status = $2, updated_at = now()${final ? ', closed_at = now()' : ''}${cols.map((k, i) => `, ${k} = $${i + 3}`).join('')} where id = $1`,
    [orderId, to, ...cols.map((k) => (k === 'flags' ? JSON.stringify(set[k]) : set[k]))]);
  await logEvent(c, orderId, o.status, to, actor, opts.reason);
  // Erinnerungs-Leiter endet mit der Bestellung; Statuswechsel mit Handlung oder Entlastung lösen einen neutralen Push aus.
  const pid = (await one<{ patient_id: string }>('select patient_id from rx_order where id = $1', [orderId], c))!.patient_id;
  if (to === 'GESENDET') await cancelPending(c, pid, 'Bestellt');
  if (PUSH_ON.includes(to)) await notifyStatus(c, pid);
  await audit(c, actor, opts.action ?? `order.${to.toLowerCase()}`, 'rx_order', orderNo(o.no), { from: o.status, to, reason: opts.reason, ...(opts.details ?? {}) }, opts.ip);
  return { from: o.status, to, no: o.no };
}

export async function logEvent(c: Q, orderId: string, from: State | null, to: State, actor: Actor, reason: string, at?: Date) {
  await c.query(
    `insert into order_event (order_id, from_state, to_state, actor_type, actor_id, actor_label, reason, at) values ($1,$2,$3,$4,$5,$6,$7, coalesce($8, now()))`,
    [orderId, from, to, actor.type, actor.id ?? null, actor.label, reason, at ?? null]);
}

export async function events(c: Q, orderId: string) {
  return q<{ from_state: State | null; to_state: State; actor_type: string; actor_label: string; reason: string; at: string }>(
    'select from_state, to_state, actor_type, actor_label, reason, at from order_event where order_id = $1 order by at, id', [orderId], c);
}

/** Entwürfe nach 48 h (G13) und Kontrollen ohne Termin nach 30 Tagen verfallen. Läuft periodisch; liefert die Anzahl. */
export async function expireStale(c: Q, now = new Date()) {
  const rows = await q<{ id: string; status: State }>(
    `select id, status from rx_order
      where (status = 'VORBEREITET' and not autopilot and created_at < $1::timestamptz - interval '48 hours')
         or (status = 'KONTROLLE' and updated_at < $1::timestamptz - interval '30 days')`, [now], c);
  for (const r of rows) {
    await transition(c, r.id, 'VERFALLEN', { type: 'SYSTEM', label: 'Zeitablauf' }, {
      reason: r.status === 'VORBEREITET' ? 'Entwurf älter als 48 Stunden' : 'Kein Kontrolltermin innert 30 Tagen',
    });
  }
  return rows.length;
}

export const label: Record<State, string> = {
  VORBEREITET: 'vorbereitet', GESENDET: 'gesendet', KONTROLLE: 'Kontrolle verlangt', FREIGEGEBEN: 'freigegeben', GEDRUCKT: 'gedruckt',
  UNTERSCHRIEBEN: 'unterschrieben', VERSENDET: 'versendet', EINGETROFFEN: 'eingetroffen', ABGEGEBEN: 'abgegeben', ABGELEHNT: 'abgelehnt',
  ZURUECKGEZOGEN: 'zurückgezogen', VERFALLEN: 'verfallen',
};
