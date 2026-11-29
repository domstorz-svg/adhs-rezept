import type { Rule } from './types.js';
export default {
  id: 'fruehe-bestellung', version: 1, level: 'ACHTUNG',
  title: 'Frühe Bestellung: mehr als 14 Tage Vorrat beim Bestellen',
  action: 'Grund erfragen (Taste N) oder später freigeben.',
  check: (c) => c.flags.includes('FRUEH'),
} satisfies Rule;
