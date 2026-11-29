// Status mit Prognose («Nie wieder leer», Kern 5): vier Stufen mit echtem Zeitstempel und einer Prognose aus den
// Median-Durchlaufzeiten der Praxis. Verzögert sich etwas, sagt die App es zuerst.
import { q, type Q } from './db.js';

export const STAGES = [
  { key: 'GESENDET', label: 'Gesendet' },
  { key: 'FREIGEGEBEN', label: 'Ärztin' },
  { key: 'VERSENDET', label: 'Unterwegs' },
  { key: 'EINGETROFFEN', label: 'Bereit' },
] as const;
const HOUR = 3_600_000;
/** Ohne genug Erfahrung (weniger als 3 Bestellungen pro Schritt): vorsichtige Standardwerte. */
export const DEFAULT_HOURS = [6, 20, 24];
export const MIN_SAMPLES = 3;

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Median-Stunden je Schritt (gesendet→Ärztin, Ärztin→unterwegs, unterwegs→bereit) der letzten 90 Tage. */
export async function practiceMedians(c?: Q): Promise<{ hours: number[]; samples: number[] }> {
  const rows = await q<{ order_id: string; to_state: string; at: string }>(
    `select order_id, to_state, min(at) at from order_event where to_state in ('GESENDET','FREIGEGEBEN','VERSENDET','EINGETROFFEN')
       and at > now() - interval '90 days' group by order_id, to_state`, [], c);
  const by = new Map<string, Record<string, number>>();
  for (const r of rows) by.set(r.order_id, { ...(by.get(r.order_id) ?? {}), [r.to_state]: new Date(r.at).getTime() });
  const segs: number[][] = [[], [], []];
  for (const t of by.values()) {
    for (let i = 0; i < 3; i++) {
      const a = t[STAGES[i].key], b = t[STAGES[i + 1].key];
      if (a && b && b >= a) segs[i].push((b - a) / HOUR);
    }
  }
  return {
    hours: segs.map((s, i) => (s.length >= MIN_SAMPLES ? Math.round(median(s)! * 10) / 10 : DEFAULT_HOURS[i])),
    samples: segs.map((s) => s.length),
  };
}

const STAGE_OF: Record<string, number> = { GESENDET: 0, FREIGEGEBEN: 1, GEDRUCKT: 1, UNTERSCHRIEBEN: 1, VERSENDET: 2, EINGETROFFEN: 3 };

export type Timeline = {
  stages: { key: string; label: string; at: string | null; expected: string | null }[];
  current: number;
  readyBy: string | null;
  delayed: boolean;
};

/** Zeitleiste für eine Bestellung aus ihren Ereignissen. Für Zustände ohne Fortschritt (Entwurf, Kontrolle, abgeschlossen) null. */
export function timeline(status: string, events: { state: string; at: string | Date }[], medianHours: number[], now = Date.now()): Timeline | null {
  const cur = STAGE_OF[status];
  if (cur === undefined) return null;
  const first = (k: string) => { const e = events.find((x) => x.state === k); return e ? new Date(e.at).getTime() : null; };
  const reached = STAGES.map((s, i) => (i <= cur ? first(s.key) : null));
  // Zeitpunkt der zuletzt erreichten Stufe; fehlt er (alte Daten), gilt jetzt.
  let t = reached[cur] ?? now;
  let delayed = false;
  const expected: (number | null)[] = STAGES.map(() => null);
  for (let i = cur + 1; i < STAGES.length; i++) {
    const dur = medianHours[i - 1] * HOUR;
    let e = t + dur;
    if (i === cur + 1 && now > t + dur * 1.5) { delayed = true; e = now + dur * 0.5; }
    else if (e < now) e = now;
    expected[i] = e;
    t = e;
  }
  return {
    stages: STAGES.map((s, i) => ({ key: s.key, label: s.label, at: reached[i] ? new Date(reached[i]!).toISOString() : null, expected: expected[i] ? new Date(expected[i]!).toISOString() : null })),
    current: cur,
    readyBy: cur < 3 ? new Date(expected[3]!).toISOString() : null,
    delayed,
  };
}
