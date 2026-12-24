import type { Rule } from './types.js';
export default {
  id: 'offene-bezuege', version: 1, level: 'ACHTUNG',
  title: 'Vom letzten 3-Monats-Rezept ist noch etwas offen',
  action: 'Grund erfragen (Taste N). Bei einem neuen Rezept das alte in der Apotheke entwerten lassen.',
  check: (c) => (c.openRefills > 0 ? { detail: c.openRefills === 1 ? 'noch 1 Monat nicht bezogen' : `noch ${c.openRefills} Monate nicht bezogen` } : false),
} satisfies Rule;
