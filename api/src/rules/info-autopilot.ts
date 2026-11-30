import type { Rule } from './types.js';
export default {
  id: 'autopilot', version: 1, level: 'INFO',
  title: 'Vom Autopiloten vorbereitet, vom Patienten bestätigt',
  action: 'Keine Handlung nötig.',
  check: (c) => c.autopilot,
} satisfies Rule;
