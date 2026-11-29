export const DAY = 86_400_000;
export const CONTROL_INTERVAL_DAYS = 180;
export const EARLY_ORDER_DAYS = 14; // Bestellung mit mehr Vorrat gilt als «früh»
export const REMIND_AT_DAYS = 10;

export const OPEN_STATUSES = ['EINGEGANGEN', 'KONTROLLE', 'FREIGEGEBEN', 'VERSENDET', 'BEREIT'] as const;

export function supplyDays(m: { tablets_on_hand: number; tablets_per_day: number; counted_at: Date | string }, now = Date.now()) {
  const elapsed = Math.max(0, (now - new Date(m.counted_at).getTime()) / DAY);
  const left = m.tablets_on_hand - m.tablets_per_day * elapsed;
  // Angebrochene Tagesdosis zählt noch als vorhanden (ganze Tabletten).
  return Math.max(0, Math.floor(Math.ceil(left - 1e-9) / m.tablets_per_day));
}

export function tabletsLeft(m: { tablets_on_hand: number; tablets_per_day: number; counted_at: Date | string }, now = Date.now()) {
  const elapsed = Math.max(0, (now - new Date(m.counted_at).getTime()) / DAY);
  return Math.max(0, Math.round(m.tablets_on_hand - m.tablets_per_day * elapsed));
}

export function controlDue(lastControl: Date | string | null, now = Date.now()) {
  if (!lastControl) return true;
  return (now - new Date(lastControl).getTime()) / DAY > CONTROL_INTERVAL_DAYS;
}

export function daysSince(d: Date | string | null, now = Date.now()) {
  return d ? Math.floor((now - new Date(d).getTime()) / DAY) : null;
}

export const orderNo = (n: number) => `B-${n}`;

// Erlaubte Antworten im Check-in (keine Freitexte = keine unstrukturierten Gesundheitsdaten).
export const CHECKIN = {
  Wirkung: ['gut', 'mittel', 'schwach'],
  Nebenwirkungen: ['keine', 'weniger Appetit', 'Schlafprobleme', 'etwas anderes'],
  Schlaf: ['gut', 'mittel', 'schlecht'],
} as const;
export const CHECKIN_OK = new Set(['gut', 'keine']);
