// Offline-Demo (EXPO_PUBLIC_DEMO=1): Die Web-Vorschau läuft ohne Server. Diese Datei spielt die Patienten-API
// im Browser nach, mit erfundenen Beispieldaten (Luca M.). Stand liegt im localStorage; «Gerät vergessen» setzt zurück.
// Die Praxis wird simuliert: Eine gesendete Bestellung rückt alle ~20 Sekunden eine Stufe weiter.
import type { PatientHistory, PatientHome, Timeline } from '../../contract';

const DAY = 86_400_000;
const STEP_MS = 20_000;
const KEY = 'demo_state_v2';
const STAGES = [
  { key: 'GESENDET', label: 'Gesendet' },
  { key: 'FREIGEGEBEN', label: 'Ärztin' },
  { key: 'VERSENDET', label: 'Unterwegs' },
  { key: 'EINGETROFFEN', label: 'Bereit' },
] as const;
const STAGE_OF: Record<string, number> = { GESENDET: 0, FREIGEGEBEN: 1, VERSENDET: 2, EINGETROFFEN: 3 };
const OPEN = ['VORBEREITET', 'GESENDET', 'KONTROLLE', 'FREIGEGEBEN', 'VERSENDET', 'EINGETROFFEN'];
const PER_DAY = 1;
const REFILL_DAYS = 92; // wie auf dem Server: so lange gelten offene Bezüge
const PHARMACIES = [['p1', 'Apotheke am See', 'Musterstadt'], ['p2', 'Bahnhof Apotheke', 'Musterstadt'], ['p3', 'Dorf-Apotheke', 'Beispielwil']] as const;

type Order = {
  id: string; no: string; status: string; months: number; createdAt: string; updatedAt: string;
  events: { state: string; at: string }[]; emergency: boolean; autopilot: boolean;
  checkin: Record<string, string> | null; refillsLeft?: number; pickedUpAt?: string | null;
};
type Msg = { id: string; fromPatient: boolean; body: string; at: string; read: boolean };
type St = {
  activated: boolean; pin: string;
  onHand: number; countedAt: number; okSince: number;
  autopilot: { on: boolean; days: number; chosen: boolean };
  anchors: { wake: string; home: string };
  intake: { enabled: boolean; time1: string; time2: string | null; day: string; log: Record<number, 'taken' | 'skipped'> };
  orders: Order[]; nextNo: number; lastCheckin: Record<string, string>;
  messages: Msg[]; slots: { id: string; at: string; minutes: number; kind: string; mine: boolean }[];
  reminder: string | null; pharmacy: string; history: Record<string, 'taken' | 'skipped'>;
};

class DemoError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }

const iso = (t: number) => new Date(t).toISOString();
const uid = () => crypto.randomUUID().slice(0, 8);
const dayKey = (t: number) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
const today = () => dayKey(Date.now());

function fresh(): St {
  const now = Date.now();
  const at = (days: number, h: number, mi = 0) => { const d = new Date(now + days * DAY); d.setHours(h, mi, 0, 0); return iso(d.getTime()); };
  return {
    activated: false, pin: '',
    onHand: 9 * PER_DAY, countedAt: now, okSince: now - 214 * DAY,
    autopilot: { on: false, days: 10, chosen: false },
    anchors: { wake: '07:30', home: '18:00' },
    intake: { enabled: true, time1: '07:30', time2: null, day: today(), log: {} },
    orders: [{
      id: uid(), no: 'B-1041', status: 'ABGEGEBEN', months: 1, createdAt: iso(now - 24 * DAY), updatedAt: iso(now - 21 * DAY), pickedUpAt: iso(now - 21 * DAY),
      events: [], emergency: false, autopilot: false, checkin: { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut' },
    }],
    nextNo: 1042, lastCheckin: { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut' },
    messages: [
      { id: uid(), fromPatient: true, body: 'Grüezi, kann ich die Tabletten auch in einer anderen Apotheke abholen?', at: iso(now - 20 * DAY), read: true },
      { id: uid(), fromPatient: false, body: 'Ja, das geht. Sagen Sie uns einfach welche, wir schicken das Rezept dorthin. Freundliche Grüsse, Praxis', at: iso(now - 20 * DAY + 3 * 3_600_000), read: false },
    ],
    slots: [
      { id: uid(), at: at(2, 9), minutes: 20, kind: 'VIDEO', mine: false },
      { id: uid(), at: at(2, 14, 30), minutes: 20, kind: 'VIDEO', mine: false },
      { id: uid(), at: at(4, 10), minutes: 20, kind: 'VIDEO', mine: false },
      { id: uid(), at: at(7, 8, 30), minutes: 20, kind: 'VIDEO', mine: false },
      { id: uid(), at: at(9, 16), minutes: 20, kind: 'VIDEO', mine: false },
    ],
    reminder: null, pharmacy: 'p1',
    // Vier Wochen Beispiel-Verlauf mit ein paar leeren Tagen.
    history: Object.fromEntries(Array.from({ length: 27 }, (_, i) => i + 1).filter((i) => ![4, 11, 12, 19].includes(i)).map((i) => [dayKey(now - i * DAY), i === 8 ? 'skipped' as const : 'taken' as const])),
  };
}

let st: St = load();
function load(): St {
  try { const raw = localStorage.getItem(KEY); if (raw) return JSON.parse(raw); } catch { /* ignore */ }
  return fresh();
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* ignore */ } };

function tabletsLeft(now = Date.now()) {
  const used = Math.floor((now - st.countedAt) / DAY) * PER_DAY;
  return Math.max(0, st.onHand - used);
}
const supplyDays = () => Math.floor(tabletsLeft() / PER_DAY);
const openOrder = () => st.orders.find((o) => OPEN.includes(o.status));
const latest = () => st.orders[st.orders.length - 1] ?? null;

function newOrder(status: string, months: number, checkin: Record<string, string> | null, extra: Partial<Order> = {}): Order {
  const now = iso(Date.now());
  const o: Order = { id: uid(), no: `B-${st.nextNo++}`, status, months, createdAt: now, updatedAt: now, events: status === 'VORBEREITET' ? [] : [{ state: status, at: now }], emergency: false, autopilot: false, checkin, ...extra };
  st.orders.push(o);
  return o;
}
function move(o: Order, to: string) {
  const now = iso(Date.now());
  o.status = to; o.updatedAt = now; o.events.push({ state: to, at: now });
}
function praxisMsg(body: string) { st.messages.push({ id: uid(), fromPatient: false, body, at: iso(Date.now()), read: false }); }

/** Offener Monat eines 3-Monats-Rezepts. */
function refill() {
  if (st.orders.some((o) => OPEN.includes(o.status) && o.status !== 'VORBEREITET')) return null;
  return st.orders.find((o) => o.status === 'ABGEGEBEN' && !!o.refillsLeft && Date.now() - new Date(o.updatedAt).getTime() < REFILL_DAYS * DAY) ?? null;
}

/** Simulierte Praxis: Freigabe, Versand, Eintreffen in Schritten. */
function tick() {
  const o = openOrder();
  if (o && ['GESENDET', 'FREIGEGEBEN', 'VERSENDET'].includes(o.status) && Date.now() - new Date(o.updatedAt).getTime() > STEP_MS) {
    const next = { GESENDET: 'FREIGEGEBEN', FREIGEGEBEN: 'VERSENDET', VERSENDET: 'EINGETROFFEN' }[o.status as 'GESENDET']!;
    move(o, next);
    if (next === 'FREIGEGEBEN') praxisMsg('Ihre Bestellung ist freigegeben. Das Rezept geht heute noch an die Apotheke.');
  }
  // Autopilot: unter der Schwelle liegt die Bestellung vorbereitet bereit.
  const paused = latest()?.status === 'ZURUECKGEZOGEN' && Date.now() - new Date(latest()!.updatedAt).getTime() < 3 * DAY;
  if (st.autopilot.on && !openOrder() && !refill() && !paused && supplyDays() <= st.autopilot.days) {
    newOrder('VORBEREITET', 1, null, { autopilot: true });
  }
  if (st.intake.day !== today()) { if (st.intake.log[1]) st.history[st.intake.day] = st.intake.log[1]; st.intake = { ...st.intake, day: today(), log: {} }; }
}

/** Bezug buchen. War der Vorrat leer, zählt «gut versorgt» in der Demo einfach weiter. */
function dispense(months: number) { st.onHand = tabletsLeft() + months * 30 * PER_DAY; st.countedAt = Date.now(); }

function history(): PatientHistory {
  return {
    days: Array.from({ length: 28 }, (_, i) => {
      const day = dayKey(Date.now() - (27 - i) * DAY);
      return { day, state: (day === today() ? st.intake.log[1] : st.history[day]) ?? 'none' };
    }),
    orders: [...st.orders].reverse().filter((o) => o.status !== 'VORBEREITET').slice(0, 6).map((o) => ({ id: o.id, no: o.no, status: o.status, months: o.months, createdAt: o.createdAt, pickedUpAt: o.pickedUpAt ?? null, checkin: o.checkin ?? {} })),
  };
}

function timeline(o: Order): Timeline | null {
  const cur = STAGE_OF[o.status];
  if (cur === undefined) return null;
  const hours = [0.1, 0.1, 0.1];
  let t = new Date(o.updatedAt).getTime();
  const expected: (number | null)[] = STAGES.map(() => null);
  for (let i = cur + 1; i < STAGES.length; i++) { t = Math.max(Date.now(), t + hours[i - 1] * 3_600_000); expected[i] = t; }
  const first = (k: string) => o.events.find((e) => e.state === k)?.at ?? null;
  return {
    stages: STAGES.map((s, i) => ({ key: s.key, label: s.label, at: i <= cur ? first(s.key) ?? o.updatedAt : null, expected: expected[i] ? iso(expected[i]!) : null })),
    current: cur, readyBy: cur < 3 ? iso(expected[3]!) : null, delayed: false,
  };
}

function home(): PatientHome {
  tick();
  const days = supplyDays();
  const o = latest();
  const appt = st.slots.find((s) => s.mine);
  const care = Math.floor((Date.now() - st.okSince) / DAY);
  const pause = false;
  const rf = refill();
  return {
    firstName: 'Luca',
    medication: { name: 'Methylphenidat ret. 36 mg', dose: '1-0-0', tabletsPerDay: PER_DAY, tabletsLeft: tabletsLeft(), pauseWeekdays: [] },
    supplyDays: days, supplyUntil: iso(Date.now() + days * DAY), supplyUncertainDays: 0,
    supplyCheck: { due: false, tablets: tabletsLeft() },
    remindAtDays: 10, pharmacy: PHARMACIES.find((p) => p[0] === st.pharmacy)![1], doctor: 'Dr. med. A. Keller', streakDays: care,
    care: { totalDays: care, since: iso(st.okSince), newSection: false },
    refill: rf ? { left: rf.refillsLeft!, due: days <= 10, validUntil: iso(new Date(rf.updatedAt).getTime() + REFILL_DAYS * DAY) } : null,
    emergencyAvailable: days < 4,
    intake: {
      enabled: st.intake.enabled, time1: st.intake.time1, time2: st.intake.time2, secondPossible: false, pauseToday: pause,
      doses: [{ dose: 1, time: st.intake.time1, state: st.intake.log[1] ?? 'open' }],
    },
    controlDueBy: iso(Date.now() + 106 * DAY), controlDue: false,
    nextAppointment: appt ? { at: appt.at, minutes: appt.minutes, kind: appt.kind } : null,
    order: o ? {
      id: o.id, no: o.no, status: o.status, months: o.months, createdAt: o.createdAt, updatedAt: o.updatedAt,
      events: o.events, timeline: timeline(o), emergency: o.emergency, autopilot: o.autopilot,
      prepared: o.status === 'VORBEREITET' ? { needsCheckin: false, checkin: st.lastCheckin } : null,
    } : null,
    autopilot: st.autopilot,
    anchors: st.anchors,
    messages: st.messages.length, unreadMessages: st.messages.filter((m) => !m.fromPatient && !m.read).length,
    reminder: st.reminder && new Date(st.reminder).getTime() > Date.now() ? st.reminder : null,
  };
}

function sendPrepared(o: Order, checkin?: Record<string, string>, months?: number) {
  o.checkin = checkin ?? st.lastCheckin; if (months) o.months = months;
  st.lastCheckin = o.checkin;
  move(o, 'GESENDET');
  st.reminder = null;
  return { id: o.id, no: o.no };
}

function nextAt(preset: string) {
  const d = new Date();
  const set = (hm: string, plusDay: boolean) => { const [h, mi] = hm.split(':').map(Number); if (plusDay) d.setDate(d.getDate() + 1); d.setHours(h, mi, 0, 0); };
  if (preset === 'today18') set('18:00', new Date().getHours() >= 18);
  else if (preset === 'at_home') set(st.anchors.home, new Date().getHours() * 60 + new Date().getMinutes() >= Number(st.anchors.home.slice(0, 2)) * 60 + Number(st.anchors.home.slice(3)));
  else set(st.anchors.wake, true);
  return d;
}

type Body = any;
function route(method: string, path: string, b: Body): unknown {
  const P = (p: string) => method === 'POST' && path === p;
  const G = (p: string) => method === 'GET' && path === p;

  if (P('/activate')) {
    const code = String(b.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code !== 'DEMOLUCA') throw new DemoError(401, 'Code ungültig oder abgelaufen. Demo-Code: DEMO-LUCA', 'BAD_CODE');
    if (b.birthYear !== 1991) throw new DemoError(401, 'Angaben stimmen nicht. Demo-Jahrgang: 1991', 'BAD_CODE');
    st = fresh(); st.activated = true; st.pin = b.pin;
    return { deviceId: 'demo-device', deviceSecret: '', token: 'demo' };
  }
  if (P('/forget-device')) { st = fresh(); try { localStorage.removeItem(KEY); } catch { /* ignore */ } return { ok: true }; }
  if (P('/unlock')) {
    if (!st.activated) throw new DemoError(401, 'Dieses Gerät ist nicht mehr angemeldet', 'DEVICE_REVOKED');
    if (b.pin !== st.pin) throw new DemoError(401, 'PIN falsch. Versuch es nochmals.', 'BAD_PIN');
    return { token: 'demo' };
  }
  if (P('/logout') || P('/push-token')) return { ok: true };
  if (G('/home')) return home();

  if (P('/supply/confirm')) { st.onHand = tabletsLeft(); st.countedAt = Date.now(); return { ok: true, tabletsLeft: st.onHand }; }
  if (P('/supply')) { st.onHand = Number(b.tabletsLeft); st.countedAt = Date.now(); return { ok: true }; }

  if (P('/orders')) {
    const open = openOrder();
    const checkin = { Wirkung: b.Wirkung, Nebenwirkungen: b.Nebenwirkungen, Schlaf: b.Schlaf };
    if (open?.status === 'VORBEREITET') return sendPrepared(open, checkin, b.months);
    if (open) throw new DemoError(409, 'Es läuft schon eine Bestellung', 'OPEN_ORDER');
    st.lastCheckin = checkin; st.reminder = null;
    const o = newOrder('GESENDET', b.months, checkin);
    return { id: o.id, no: o.no };
  }
  if (P('/orders/emergency')) {
    if (supplyDays() >= 4) throw new DemoError(409, 'Dein Vorrat reicht noch. Bestell einfach wie gewohnt.', 'NOT_EMERGENCY');
    const open = openOrder();
    if (open && !['VORBEREITET', 'GESENDET', 'KONTROLLE'].includes(open.status)) throw new DemoError(409, 'Dein Rezept ist schon freigegeben und unterwegs. Die Praxis weiss Bescheid.', 'ALREADY_APPROVED');
    if (open?.status === 'VORBEREITET') { sendPrepared(open); open.emergency = true; }
    else if (open) open.emergency = true;
    else newOrder('GESENDET', 1, st.lastCheckin, { emergency: true });
    return { ok: true };
  }
  if (P('/orders/current/send')) {
    const o = openOrder();
    if (o?.status !== 'VORBEREITET') throw new DemoError(409, 'Nichts vorbereitet');
    return sendPrepared(o);
  }
  if (P('/orders/current/pickup')) {
    const o = openOrder();
    if (o?.status !== 'EINGETROFFEN') throw new DemoError(409, 'Nichts zum Abholen');
    const got = Math.min(b.months ?? 1, o.months);
    move(o, 'ABGEGEBEN');
    st.orders.forEach((x) => { x.refillsLeft = 0; });
    o.refillsLeft = o.months - got; o.pickedUpAt = o.updatedAt;
    dispense(got);
    return { ok: true, refillsLeft: o.refillsLeft };
  }
  if (P('/refill')) {
    const o = refill();
    if (!o) throw new DemoError(409, 'Kein offener Bezug', 'NO_REFILL');
    o.refillsLeft!--; dispense(1);
    return { ok: true, left: o.refillsLeft };
  }
  if (G('/pharmacies')) return PHARMACIES.map(([id, name, city]) => ({ id, name, city, current: id === st.pharmacy }));
  if (P('/pharmacy')) {
    const o = openOrder();
    if ((o && ['FREIGEGEBEN', 'VERSENDET', 'EINGETROFFEN'].includes(o.status)) || refill()) throw new DemoError(409, 'Dein Rezept ist schon für die bisherige Apotheke bestimmt. Schreib der Praxis, wenn es dringend ist.', 'RX_BOUND');
    st.pharmacy = b.pharmacyId;
    return { ok: true };
  }
  if (G('/history')) return history();
  // Nur in der Demo: Zeit überspringen, damit man Vorrat und Erinnerungen erleben kann.
  if (P('/demo/skip')) {
    st.countedAt -= b.days * DAY; st.okSince -= b.days * DAY;
    const back = (t: string) => iso(new Date(t).getTime() - b.days * DAY);
    for (const o of st.orders) {
      o.createdAt = back(o.createdAt); o.updatedAt = back(o.updatedAt); if (o.pickedUpAt) o.pickedUpAt = back(o.pickedUpAt);
      for (const e of o.events) e.at = back(e.at);
    }
    const log: St['history'] = {};
    for (const [d, s] of Object.entries({ ...st.history, ...(st.intake.log[1] ? { [today()]: st.intake.log[1] } : {}) })) log[dayKey(new Date(`${d}T12:00:00Z`).getTime() - b.days * DAY)] = s;
    for (let i = 1; i < b.days; i++) log[dayKey(Date.now() - i * DAY)] = 'taken';
    st.history = log; st.intake.log = {}; st.reminder = null;
    return { ok: true };
  }
  if (P('/orders/current/withdraw')) {
    const o = st.orders.find((x) => ['VORBEREITET', 'GESENDET', 'KONTROLLE'].includes(x.status));
    if (!o) throw new DemoError(409, 'Nichts zum Zurückziehen', 'INVALID_TRANSITION');
    move(o, 'ZURUECKGEZOGEN');
    return { ok: true };
  }
  if (P('/settings')) {
    st.autopilot = { on: !!b.autopilot, days: Number(b.autopilotDays), chosen: true };
    if (!b.autopilot) { const d = st.orders.find((x) => x.status === 'VORBEREITET'); if (d) move(d, 'ZURUECKGEZOGEN'); }
    return { ok: true };
  }
  if (P('/intake')) {
    if (st.intake.log[b.dose]) return { ok: true, already: true };
    st.intake.log[b.dose] = b.taken ? 'taken' : 'skipped';
    if (b.taken) { st.onHand = Math.max(0, tabletsLeft() - PER_DAY); st.countedAt = Date.now(); }
    return { ok: true };
  }
  if (P('/intake-settings')) {
    if (b.time2) throw new DemoError(400, 'Dein Plan hat nur eine Einnahme pro Tag.', 'NO_SECOND_DOSE');
    st.intake = { ...st.intake, enabled: !!b.enabled, time1: b.time1, time2: null };
    return { ok: true };
  }
  if (P('/reminders')) { const at = nextAt(b.preset); st.reminder = iso(at.getTime()); return { remindAt: st.reminder, preset: b.preset }; }
  if (P('/anchors')) { st.anchors = { wake: b.wake, home: b.home }; return { ok: true }; }

  if (G('/slots')) return st.slots.filter((s) => new Date(s.at).getTime() > Date.now()).slice(0, 6);
  const book = method === 'POST' && path.match(/^\/slots\/([^/]+)\/book$/);
  if (book) {
    const s = st.slots.find((x) => x.id === book[1] && !x.mine);
    if (!s) throw new DemoError(409, 'Dieser Termin ist leider schon weg', 'TAKEN');
    st.slots.forEach((x) => { x.mine = false; });
    s.mine = true;
    return { ok: true, orderReturned: false };
  }
  if (P('/slots/cancel')) {
    const s = st.slots.find((x) => x.mine);
    if (!s) throw new DemoError(409, 'Kein Termin gebucht', 'NO_APPOINTMENT');
    s.mine = false;
    return { ok: true, orderWaiting: false };
  }
  if (G('/messages')) {
    const rows = [...st.messages].reverse().map((m) => ({ id: m.id, fromPatient: m.fromPatient, body: m.body, at: m.at }));
    st.messages.forEach((m) => { m.read = true; });
    return rows;
  }
  if (P('/messages')) {
    st.messages.push({ id: uid(), fromPatient: true, body: String(b.body).trim(), at: iso(Date.now()), read: true });
    // Kleine simulierte Antwort der Praxis.
    setTimeout(() => { praxisMsg('Danke für Ihre Nachricht. Wir melden uns bis morgen. (Demo-Antwort)'); save(); }, 15_000);
    return { ok: true };
  }
  if (G('/devices')) return [{ id: 'demo-device', name: 'Web-Vorschau', created_at: iso(Date.now() - 3_600_000), last_seen_at: iso(Date.now()), current: true }];
  if (P('/devices/logout-all')) { st.activated = false; return { ok: true }; }

  throw new DemoError(404, 'Nicht vorhanden in der Demo');
}

export async function demoApi(path: string, body: unknown): Promise<unknown> {
  await new Promise((r) => setTimeout(r, 150));
  try {
    const r = route(body !== undefined ? 'POST' : 'GET', path, (body ?? {}) as Body);
    return JSON.parse(JSON.stringify(r));
  } catch (e) {
    if (e instanceof DemoError) throw e;
    throw new DemoError(500, 'Etwas ist schiefgegangen');
  } finally { save(); }
}
export { DemoError };
