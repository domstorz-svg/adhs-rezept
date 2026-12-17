import type { Rule } from './types.js';
export default {
  id: 'checkin-auffaellig', version: 1, level: 'INFO',
  title: 'Bitte ansehen: Angabe der Person im Check-in',
  action: 'Im Check-in rechts ansehen; bei Bedarf Nachricht (N) oder Kontrolle (K).',
  check: (c) => (c.checkinFlags.length ? { detail: c.checkinFlags.join(', ') } : false),
} satisfies Rule;
