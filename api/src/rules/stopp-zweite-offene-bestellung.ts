import type { Rule } from './types.js';
export default {
  id: 'zweite-offene-bestellung', version: 1, level: 'STOPP',
  title: 'Es gibt noch eine zweite offene Bestellung',
  action: 'Erst die andere Bestellung abschliessen oder ablehnen.',
  check: (c) => c.otherOpenOrders > 0,
} satisfies Rule;
