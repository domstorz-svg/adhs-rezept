import type { Rule } from './types.js';
export default {
  id: 'kontrolle-faellig', version: 1, level: 'ACHTUNG',
  title: 'Kontrolle fällig (über 6 Monate)',
  action: 'Kontrolle verlangen (Taste K) oder freigeben und Termin vereinbaren.',
  check: (c) => c.daysSinceControl !== null && c.daysSinceControl > 180 && c.daysSinceControl <= 365 ? { detail: `vor ${c.daysSinceControl} Tagen` } : false,
} satisfies Rule;
