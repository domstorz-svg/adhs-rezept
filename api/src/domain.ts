import { supply, type MedInput } from './supply.js';

export const DAY = 86_400_000;
export const CONTROL_INTERVAL_DAYS = 180;
export const EARLY_ORDER_DAYS = 14; // Bestellung mit mehr Vorrat gilt als «früh»
export const REMIND_AT_DAYS = 10;


// Vorrat rechnet die Vorrats-Engine (supply.ts): Dosierplan mit Einzeldosen, Pausentage, Schweizer Zeit.
export const supplyDays = (m: MedInput, now = Date.now()) => supply(m, now).days;
export const tabletsLeft = (m: MedInput, now = Date.now()) => supply(m, now).tabletsLeft;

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
