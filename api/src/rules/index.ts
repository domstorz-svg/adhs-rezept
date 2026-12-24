// Regeltabelle: Reihenfolge = Anzeige-Reihenfolge innerhalb einer Stufe.
import { createHash } from 'node:crypto';
import type { Level, Rule, RuleContext } from './types.js';
import r1 from './stopp-zweite-offene-bestellung.js';
import r2 from './stopp-kontrolle-ueber-12-monate.js';
import r3 from './achtung-fruehe-bestellung.js';
import r4 from './achtung-kurz-nach-letzter.js';
import r5 from './achtung-drei-monate.js';
import r6 from './achtung-kontrolle-faellig.js';
import r7 from './info-autopilot.js';
import r8 from './info-checkin-auffaellig.js';
import r9 from './info-termin-gebucht.js';
import r10 from './achtung-offene-bezuege.js';

export type { Level, Rule, RuleContext };
export const RULES: readonly Rule[] = [r1, r2, r10, r3, r4, r5, r6, r7, r8, r9];
const LEVEL_ORDER: Record<Level, number> = { STOPP: 0, ACHTUNG: 1, INFO: 2 };

/** Version des Regelwerks: ändert sich, sobald eine Regel dazukommt, wegfällt oder ihre Version wechselt. Steht im Protokoll. */
export const RULESET_VERSION = `R-${createHash('sha256').update(RULES.map((r) => `${r.id}@${r.version}`).join('|')).digest('hex').slice(0, 8)}`;

export type Warning = { id: string; version: number; level: Level; title: string; action: string; detail?: string };

export function evaluate(c: RuleContext): Warning[] {
  const out: Warning[] = [];
  for (const r of RULES) {
    const hit = r.check(c);
    if (!hit) continue;
    out.push({ id: r.id, version: r.version, level: r.level, title: r.title, action: r.action, ...(typeof hit === 'object' ? { detail: hit.detail } : {}) });
  }
  return out.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}
