import type { Rule } from './types.js';
export default {
  id: 'kurz-nach-letzter', version: 1, level: 'ACHTUNG',
  title: 'Weniger als 20 Tage seit der letzten Bestellung',
  action: 'Bezüge in der BtM-Übersicht prüfen.',
  check: (c) => c.flags.includes('KURZ_NACH_LETZTER'),
} satisfies Rule;
