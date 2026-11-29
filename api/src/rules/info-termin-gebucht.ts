import type { Rule } from './types.js';
export default {
  id: 'termin-gebucht', version: 1, level: 'INFO',
  title: 'Nach verlangter Kontrolle hat der Patient einen Termin gebucht',
  action: 'Freigeben oder bis zum Termin warten.',
  check: (c) => c.flags.includes('TERMIN_GEBUCHT'),
} satisfies Rule;
