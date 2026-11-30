import type { Rule } from './types.js';
export default {
  id: 'drei-monate-ohne-begruendung', version: 1, level: 'ACHTUNG',
  title: '3 Monate gewünscht: Begründung in der Krankengeschichte nötig',
  action: 'Beim Freigeben die Begründung bestätigen oder 1 Monat freigeben.',
  check: (c) => c.months === 3,
} satisfies Rule;
