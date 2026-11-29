// Rezept-Strasse: Sammeldruck aufs amtliche BtM-Formular als PDF («Nie wieder leer», Kapitel 05, MPA).
// Eine Seite pro Rezept, Felder an festen Positionen (mm) plus einstellbarer Versatz für den Drucker, Strichcode mit der
// Bestellnummer für den Scan beim Versand. Zum Schluss eine Begleitliste pro Apotheke.
// ACHTUNG: Die Feldpositionen sind ein Platzhalter-Layout. Vor dem Einsatz mit einem echten Formular abgleichen (FORM unten).
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { code128Bars } from './barcode.js';

const MM = 72 / 25.4;
/** Formulargrösse und Feldpositionen in mm, gemessen von oben links. */
export const FORM = {
  width: 148, height: 210,
  fields: {
    patient: { x: 14, y: 38 }, birth: { x: 110, y: 38 },
    medication: { x: 14, y: 70 }, dose: { x: 14, y: 80 }, quantity: { x: 14, y: 92 },
    doctor: { x: 14, y: 150 }, date: { x: 110, y: 150 }, pharmacy: { x: 14, y: 168 },
    barcode: { x: 84, y: 186, w: 52, h: 12 },
  },
};

export type PrintItem = {
  no: string; patient: string; ref: string; birthYear: number; medication: string; dose: string;
  quantity: number; months: number; doctor: string; pharmacy: string; decidedAt: string | Date;
};

const ONES = ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
const TENS = ['', '', 'zwanzig', 'dreissig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'];
/** Zahl in Worten (Schweizer Schreibweise, bis 999), zur Kontrolle der Menge. */
export function inWords(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999) return String(n);
  if (n < 20) return ONES[n];
  if (n < 100) { const o = n % 10, t = Math.floor(n / 10); return o ? `${o === 1 ? 'ein' : ONES[o]}und${TENS[t]}` : TENS[t]; }
  const h = Math.floor(n / 100), r = n % 100;
  return `${h === 1 ? 'ein' : ONES[h]}hundert${r ? inWords(r) : ''}`;
}

const dateCH = (d: string | Date) => new Intl.DateTimeFormat('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Zurich' }).format(new Date(d));

export async function renderBatch(items: PrintItem[], offset = { x: 0, y: 0 }, demo = true): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('BtM-Rezepte Sammeldruck');
  pdf.setCreator('Rezept-Begleiter (Demo)');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  for (const it of items) {
    const page = pdf.addPage([FORM.width * MM, FORM.height * MM]);
    const at = (f: { x: number; y: number }) => ({ x: (f.x + offset.x) * MM, y: (FORM.height - f.y - offset.y) * MM });
    const text = (s: string, f: { x: number; y: number }, size = 11, fnt: PDFFont = font) => page.drawText(s, { ...at(f), size, font: fnt, color: rgb(0, 0, 0) });
    const F = FORM.fields;
    text(it.patient, F.patient, 12, bold);
    text(`Jg. ${it.birthYear}`, F.birth);
    text(it.medication, F.medication, 12, bold);
    text(`Dosierung ${it.dose}`, F.dose);
    text(`${it.quantity} Tabletten (${inWords(it.quantity)}) · ${it.months === 3 ? '3 Monate, Teilbezug' : '1 Monat'}`, F.quantity);
    text(it.doctor, F.doctor);
    text(dateCH(it.decidedAt), F.date);
    text(`Apotheke: ${it.pharmacy}`, F.pharmacy, 10);
    drawBarcode(page, it.no, { x: F.barcode.x + offset.x, y: F.barcode.y + offset.y, w: F.barcode.w, h: F.barcode.h }, font);
    if (demo) page.drawText('DEMO · erfundene Daten · kein gültiges Rezept', { x: 14 * MM, y: 6 * MM, size: 8, font, color: rgb(0.6, 0.1, 0.1) });
  }
  // Begleitliste pro Apotheke: Kontrolle beim Einpacken, Häkchen pro Formular.
  const byPharmacy = new Map<string, PrintItem[]>();
  for (const it of items) byPharmacy.set(it.pharmacy, [...(byPharmacy.get(it.pharmacy) ?? []), it]);
  for (const [ph, list] of byPharmacy) {
    const page = pdf.addPage([210 * MM, 297 * MM]);
    let y = 297 - 20;
    const line = (s: string, size = 11, fnt = font) => { page.drawText(s, { x: 18 * MM, y: y * MM, size, font: fnt }); y -= size * 0.55; };
    line(`Begleitliste · ${ph}`, 16, bold); y -= 4;
    line(`${list.length} BtM-Rezept${list.length > 1 ? 'e' : ''} im Original · ${dateCH(new Date())}`); y -= 4;
    for (const it of list) line(`[  ]  ${it.no}   ${it.patient} (${it.ref})   ${it.medication}, ${it.quantity} Tabletten`);
    y -= 6;
    line('Formularnummer jedes Rezepts beim Versand scannen. Erst dann gilt es im System als versendet.', 10);
    if (demo) line('DEMO · erfundene Daten', 9);
  }
  return pdf.save();
}

function drawBarcode(page: PDFPage, text: string, box: { x: number; y: number; w: number; h: number }, font: PDFFont) {
  const { bars, modules } = code128Bars(text);
  const quiet = 10;
  const unit = box.w / (modules + 2 * quiet);
  const top = FORM.height - box.y;
  for (const [x, w] of bars) {
    page.drawRectangle({ x: (box.x + (quiet + x) * unit) * MM, y: (top - box.h) * MM, width: w * unit * MM, height: (box.h - 3) * MM, color: rgb(0, 0, 0) });
  }
  page.drawText(text, { x: (box.x + quiet * unit) * MM, y: (top - box.h - 3.5) * MM, size: 8, font }); // unter den Strichen
}
