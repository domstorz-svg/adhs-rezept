// Gestaltung im SINO-Handystil «still»: ruhig, hell, eine Sache je Seite, keine Kapseln, Rahmen, Schatten oder Verläufe.
// Ein Zustand steht nie nur in Farbe, immer mit Wort oder Zeichen. Quelle: sino-atelier, melden/still.css (Stand 10.12.2026).
import { Platform, TextStyle } from 'react-native';

const PAPER = '#F7F6F1';

export const C = {
  paper: PAPER, frame: '#ECEBE5', ink: '#16161A', sec: '#4A4B50', line: '#D9D8D1', off: '#8F948F',
  wald: '#1F3A2B',
};

/** Bereichsfarben: bf = Zeichen und Flächen, bft = Text in der Bereichsfarbe (Kontrast 7:1 auf Papier). */
export const AREAS = {
  wald: { bf: '#1F3A2B', bft: '#1F3A2B' },     // Start, Nachrichten
  see: { bf: '#45708A', bft: '#2D4E61' },      // Bestellen
  gold: { bf: '#9A7424', bft: '#6B4F12' },     // Vorrat
  salbei: { bf: '#4F7A6A', bft: '#2F5A4B' },   // Einnahme, «gut versorgt»
  schiefer: { bf: '#56616B', bft: '#3D474F' }, // Ich, Geräte
  pflaume: { bf: '#6B4F6E', bft: '#4F3552' },  // Ärztin, Freigabe, Termine
  rost: { bf: '#A0522D', bft: '#7A3A1C' },     // nur Dringendes: Vorrat fast leer, Notfall
} as const;
export type Area = keyof typeof AREAS;

/** Bereichsfarbe auf Papier gemischt (wie color-mix(in srgb, bf p%, Papier)). */
export function tint(hex: string, pct: number): string {
  const a = parseInt(hex.slice(1), 16), b = parseInt(PAPER.slice(1), 16);
  const mix = (sh: number) => Math.round(((a >> sh) & 255) * pct / 100 + ((b >> sh) & 255) * (1 - pct / 100));
  return `#${[16, 8, 0].map((sh) => mix(sh).toString(16).padStart(2, '0')).join('')}`;
}

// Systemschrift (SF Pro auf Apple, Roboto auf Android). Im Web derselbe Stapel wie SINO.
const SYS = Platform.select({ web: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', system-ui, sans-serif", default: undefined });
const DISP = Platform.select({ web: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Helvetica Neue', system-ui, sans-serif", default: undefined });
export const F: Record<'text' | 'textMed' | 'textSemi' | 'display' | 'displayBold', TextStyle> = {
  text: { fontFamily: SYS, fontWeight: '400' },
  textMed: { fontFamily: SYS, fontWeight: '500' },
  textSemi: { fontFamily: SYS, fontWeight: '600' },
  display: { fontFamily: DISP, fontWeight: '600', letterSpacing: -0.7 },
  displayBold: { fontFamily: DISP, fontWeight: '600', letterSpacing: -0.7 },
};

/** Drei Grössen je Seite: 19 (Text), 24 (Fragen), gross (Hauptsache). */
export const S = { s: 19, m: 24, l: 32 };
/** Weich und langsam; bei «Bewegung reduzieren» nur kurz einblenden. */
export const WEICH = [0.22, 1.2, 0.36, 1] as const;
