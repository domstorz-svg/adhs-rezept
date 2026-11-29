import { Platform } from 'react-native';

// Native App: Adresse der API aus EXPO_PUBLIC_API_URL. Web-Vorschau: gleiche Herkunft.
const BASE = process.env.EXPO_PUBLIC_API_URL ?? (Platform.OS === 'web' ? '' : 'http://localhost:8080');

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

let token: string | null = null;
let onLocked: () => void = () => {};
export const setToken = (t: string | null) => { token = t; };
export const setOnLocked = (fn: () => void) => { onLocked = fn; };

/** background: automatische Abfrage (Polling), verlängert die Sitzung nicht. */
export async function api<T = any>(path: string, body?: unknown, auth = true, background = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/patient${path}`, {
      method: body !== undefined ? 'POST' : 'GET',
      headers: { 'x-requested-with': 'app', ...(background ? { 'x-background': '1' } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(auth && token ? { authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Keine Verbindung. Bitte später nochmals versuchen.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && auth) { token = null; onLocked(); }
    throw new ApiError(res.status, data.error ?? 'Etwas ist schiefgegangen', data.code);
  }
  return data as T;
}

export type Home = {
  firstName: string; medication: { name: string; dose: string; tabletsPerDay: number; tabletsLeft: number; pauseWeekdays: number[] };
  supplyDays: number; supplyUntil: string; supplyUncertainDays: number; supplyCheck: { due: boolean; tablets: number }; remindAtDays: number; pharmacy: string; doctor: string; streakDays: number;
  controlDueBy: string | null; controlDue: boolean; nextAppointment: { at: string; minutes: number; kind: string } | null;
  order: { id: string; no: string; status: string; months: number; createdAt: string; updatedAt: string; events: { state: string; at: string }[]; autopilot: boolean;
    prepared: { needsCheckin: boolean; checkin: Record<string, string> | null } | null } | null;
  autopilot: { on: boolean; days: number; chosen: boolean };
  anchors: { wake: string; home: string };
  messages: number; unreadMessages: number; reminder: string | null;
};

const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const pad = (n: number) => String(n).padStart(2, '0');
// Anzeige in Schweizer Zeit, unabhängig von der Geräteeinstellung.
const zurich = (d: Date) => {
  const parts = new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { wd: g('weekday').replace('.', ''), d: g('day'), m: g('month'), y: g('year'), h: g('hour'), min: g('minute') };
};
export const fmtShort = (s: string | Date) => { const z = zurich(new Date(s)); return `${z.wd} ${z.d}.${z.m}.`; };
export const fmtDate = (s: string | Date) => { const z = zurich(new Date(s)); return `${z.d}.${z.m}.${z.y}`; };
export const fmtSlot = (s: string | Date) => { const z = zurich(new Date(s)); return `${z.wd} ${z.d}.${z.m}. · ${z.h}:${z.min}`; };
export const fmtTime = (s: string | Date) => { const z = zurich(new Date(s)); return `${z.h}:${z.min}`; };
void WD; void pad;
