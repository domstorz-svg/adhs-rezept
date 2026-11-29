import type { Rule } from './types.js';
export default {
  id: 'kontrolle-ueber-12-monate', version: 1, level: 'STOPP',
  title: 'Letzte Kontrolle vor über 12 Monaten',
  action: 'Kontrolle verlangen (Taste K). Freigeben nur mit Begründung.',
  check: (c) => (c.daysSinceControl === null ? { detail: 'Keine Kontrolle erfasst' } : c.daysSinceControl > 365 ? { detail: `vor ${c.daysSinceControl} Tagen` } : false),
} satisfies Rule;
