// Warnstufen als Regeltabelle («Nie wieder leer», Kapitel 05 und Baustein 2).
// Eine Regel pro Datei, mit Version. Regeln prüfen Organisation (Intervall, Menge, Fälligkeit), nie Therapie (Dosis, Wirkstoffwahl).
export type Level = 'STOPP' | 'ACHTUNG' | 'INFO';
export type RuleContext = {
  months: number;
  flags: string[];
  supplyDays: number;
  daysSinceControl: number | null;
  otherOpenOrders: number;
  /** Noch nicht bezogene Monate des letzten Rezepts. */
  openRefills: number;
  autopilot: boolean;
  checkinFlags: string[];
};
export type Rule = {
  id: string;
  version: number;
  level: Level;
  /** Kurz, was los ist. */
  title: string;
  /** Was zu tun ist (eine Warnung sagt immer, was zu tun ist). */
  action: string;
  check: (c: RuleContext) => boolean | { detail: string };
};
