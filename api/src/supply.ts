// Vorrats-Engine («Nie wieder leer», Kern 1 / Baustein 2).
// Vorrat = gezählter Bestand − Verbrauch nach Dosierplan seit der Zählung. Rechnet in Schweizer Zeit (Europe/Zurich),
// mit jeder Tagesdosis einzeln (z. B. 1-1-0 = morgens und mittags) und Pausentagen (z. B. Wochenende ohne).
// Deterministisch und erklärbar; prüft Organisation, nie Therapie (keine Dosisvorschläge).

export const TZ = 'Europe/Zurich';
/** Einnahmezeiten in Schweizer Zeit für die Stellen des Dosierschemas (morgens-mittags-abends-nachts). */
export const SLOT_HOURS = [8, 12, 18, 22];
/** Ab so vielen Tagen seit der letzten Zählung fragt die App «Stimmt es noch?». */
export const CHECK_AFTER_DAYS = 7;
const DAY = 86_400_000;

export type MedInput = {
  tablets_on_hand: number;
  tablets_per_day: number;
  counted_at: Date | string;
  dose_schema?: string | null;
  /** Wochentage ohne Einnahme, 0 = Sonntag … 6 = Samstag. */
  pause_weekdays?: number[] | null;
};

export type Supply = {
  /** Tabletten jetzt (geschätzt). */
  tabletsLeft: number;
  /** Kalendertage, die noch voll abgedeckt sind (heute zählt, wenn heute noch eine Einnahme ansteht). */
  days: number;
  /** Letzter voll abgedeckter Tag (Schweizer Datum, als ISO-Zeitpunkt 12:00 UTC dieses Tages). */
  until: string;
  /** Erster Tag, an dem eine Einnahme fehlt (dito). */
  emptyOn: string;
  /** Ehrliche Unsicherheit in Tagen (0 = frisch gezählt). Die App schreibt dann «etwa». */
  uncertaintyDays: number;
  daysSinceCount: number;
  /** Wöchentliche Mini-Frage fällig. */
  checkDue: boolean;
};

const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const offFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'shortOffset' });

/** Schweizer Kalenderdatum eines Zeitpunkts als [Jahr, Monat, Tag]. */
export function zurichDate(t: Date | number): [number, number, number] {
  const [y, m, d] = ymdFmt.format(new Date(t)).split('-').map(Number);
  return [y, m, d];
}
function offsetMinutes(t: number): number {
  const name = offFmt.formatToParts(new Date(t)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
}
/** Zeitpunkt für eine Schweizer Ortszeit (berücksichtigt Sommer-/Winterzeit). */
export function zurichTime(y: number, m: number, d: number, hour: number, minute = 0): Date {
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  let t = guess - offsetMinutes(guess) * 60_000;
  t = guess - offsetMinutes(t) * 60_000; // zweiter Schritt für Tage mit Zeitumstellung
  return new Date(t);
}
const dayIndex = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / DAY);
const fromIndex = (i: number) => new Date(i * DAY + 12 * 3_600_000).toISOString();

export function parseSchema(schema: string | null | undefined, tabletsPerDay: number): number[] {
  if (schema && /^\d(-\d){2,3}$/.test(schema)) return schema.split('-').map(Number);
  return [tabletsPerDay]; // unbekanntes Schema: alles morgens
}

export function supply(m: MedInput, now: Date | number = Date.now()): Supply {
  const nowT = new Date(now).getTime();
  const countedT = new Date(m.counted_at).getTime();
  const slots = parseSchema(m.dose_schema, m.tablets_per_day);
  const pauses = new Set(m.pause_weekdays ?? []);
  const perDay = slots.reduce((s, x) => s + x, 0);

  let left = m.tablets_on_hand;
  let tabletsNow: number | null = null;
  let lastCovered: number | null = null; // Tagesindex
  let todayPendingCovered = false;
  const [ty, tm, td] = zurichDate(nowT);
  const today = dayIndex(ty, tm, td);
  const [cy, cm, cd] = zurichDate(countedT);
  let idx = dayIndex(cy, cm, cd);
  let emptyIdx: number | null = null;

  for (let guard = 0; guard < 800 && emptyIdx === null; guard++, idx++) {
    const date = new Date(idx * DAY);
    const [y, mo, d] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
    const weekday = date.getUTCDay();
    let dayOk = true;
    if (!pauses.has(weekday) && perDay > 0) {
      for (let i = 0; i < slots.length; i++) {
        if (!slots[i]) continue;
        const at = zurichTime(y, mo, d, SLOT_HOURS[i]).getTime();
        if (at <= countedT) continue; // vor der Zählung eingenommen
        if (tabletsNow === null && at > nowT) tabletsNow = Math.max(0, left);
        if (left >= slots[i]) {
          left -= slots[i];
          if (idx === today && at > nowT) todayPendingCovered = true;
        } else {
          if (at > nowT) { dayOk = false; break; }
          left = 0; // in der Vergangenheit fehlte schon etwas
          dayOk = false;
        }
      }
    }
    if (dayOk) lastCovered = idx;
    else if (idx >= today) emptyIdx = idx;
  }
  if (tabletsNow === null) tabletsNow = Math.max(0, left);
  if (emptyIdx === null) emptyIdx = idx;
  const until = lastCovered ?? today - 1;
  const days = Math.max(0, until - today + (todayPendingCovered ? 1 : 0));
  const daysSinceCount = Math.max(0, Math.floor((nowT - countedT) / DAY));
  return {
    tabletsLeft: tabletsNow,
    days,
    until: fromIndex(Math.max(until, today - 1)),
    emptyOn: fromIndex(emptyIdx),
    // Jede Woche ohne Zählung kann sich ein Tag Abweichung einschleichen (vergessene oder doppelte Einnahme), höchstens 3.
    uncertaintyDays: Math.min(3, Math.floor(daysSinceCount / CHECK_AFTER_DAYS)),
    daysSinceCount,
    checkDue: daysSinceCount >= CHECK_AFTER_DAYS,
  };
}
