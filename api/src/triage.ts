// Fokus-Strasse («Nie wieder leer», Kapitel 05): Sortierung nach Risiko, deterministisch und für die Ärztin einsehbar.
// Notfall > Bitte ansehen > Routine; innerhalb der Spur nach Restvorrat. Jede Einordnung nennt ihre Gründe
// («Warum steht das oben?»). Prüft Organisation, nie Therapie: keine Dosis- oder Diagnosevorschläge.
import { CHECKIN_OK } from './domain.js';

export type Lane = 'NOTFALL' | 'AUFFAELLIG' | 'ROUTINE';
export const LANE_ORDER: Record<Lane, number> = { NOTFALL: 0, AUFFAELLIG: 1, ROUTINE: 2 };
export const EMERGENCY_DAYS = 3;

export type TriageInput = {
  /** Noch nicht bezogene Monate des letzten Rezepts. */
  openRefills?: number;
  supplyDays: number;
  flags: string[];
  months: number;
  controlDue: boolean;
  checkin: Record<string, string>;
  previous: { checkin: Record<string, string> | null; medication: string; dose: string } | null;
  medication: string;
  dose: string;
};

const FLAG_REASON: Record<string, string> = {
  NOTFALL: 'Patient meldet: fast nichts mehr',
  FRUEH: 'Frühe Bestellung (mehr als 14 Tage Vorrat)',
  KURZ_NACH_LETZTER: 'Weniger als 20 Tage seit der letzten Bestellung',
  TERMIN_GEBUCHT: 'Nach verlangter Kontrolle: Termin gebucht',
};

export function triage(i: TriageInput): { lane: Lane; why: string[] } {
  const emergency: string[] = [];
  if (i.flags.includes('NOTFALL')) emergency.push(FLAG_REASON.NOTFALL);
  if (i.supplyDays <= EMERGENCY_DAYS) emergency.push(i.supplyDays === 0 ? 'Vorrat ist aufgebraucht' : `Vorrat reicht nur noch ${i.supplyDays} ${i.supplyDays === 1 ? 'Tag' : 'Tage'}`);
  if (emergency.length) return { lane: 'NOTFALL', why: emergency };

  const notable: string[] = [];
  for (const f of i.flags) if (f !== 'NOTFALL' && FLAG_REASON[f]) notable.push(FLAG_REASON[f]);
  const changed = Object.entries(i.checkin).filter(([k, v]) => !CHECKIN_OK.has(String(v)) && i.previous?.checkin?.[k] !== v);
  for (const [k, v] of changed) notable.push(`Check-in ${k}: «${v}»${i.previous?.checkin?.[k] ? ` (zuletzt «${i.previous.checkin[k]}»)` : ''}`);
  const persisting = Object.entries(i.checkin).filter(([k, v]) => !CHECKIN_OK.has(String(v)) && i.previous?.checkin?.[k] === v);
  for (const [k, v] of persisting) notable.push(`Check-in ${k}: «${v}» wie beim letzten Mal`);
  if (i.controlDue) notable.push('Kontrolle fällig (über 6 Monate)');
  if (i.months === 3) notable.push('3 Monate gewünscht (Begründung nötig)');
  if (i.openRefills) notable.push('Vom letzten Rezept sind noch Monate offen');
  if (!i.previous) notable.push('Erste Bestellung über die App');
  else if (i.previous.medication !== i.medication || i.previous.dose !== i.dose) notable.push('Medikament oder Dosis anders als beim letzten Rezept');
  if (notable.length) return { lane: 'AUFFAELLIG', why: notable };

  return { lane: 'ROUTINE', why: ['Gleiches Medikament und gleiche Dosis wie zuletzt', 'Check-in unauffällig', 'Kontrolle nicht fällig', 'Intervall normal'] };
}
