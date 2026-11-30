// Gemeinsame Typen und die vier Bestell-Fragen.
export type Snooze = 'today18' | 'tomorrow_wake' | 'at_home';
export type Tab = 'home' | 'termine' | 'nachrichten' | 'profil';
export type View_ = { kind: 'tab' } | { kind: 'flow'; initial?: Record<string, string>; step?: number } | { kind: 'sent' } | { kind: 'picked'; until: string; streak: number };

export const Q = [
  { k: 'Wirkung', t: ['Wie ', 'wirkt', ' dein Medikament gerade?'], o: [['gut', 'Ich komme gut durch den Tag'], ['mittel', 'Hält nicht ganz an'], ['schwach', 'Merke kaum etwas']] },
  { k: 'Nebenwirkungen', t: ['Irgendwelche ', 'Nebenwirkungen?', ''], o: [['keine', 'Alles ruhig'], ['weniger Appetit', ''], ['Schlafprobleme', ''], ['etwas anderes', 'Die Praxis fragt nach']] },
  { k: 'Schlaf', t: ['Wie ', 'schläfst', ' du?'], o: [['gut', ''], ['mittel', ''], ['schlecht', '']] },
  { k: 'Menge', t: ['Für wie ', 'lange?', ''], o: [['1 Monat', 'Standard'], ['3 Monate', 'Teilbezug in der Apotheke, die Ärztin entscheidet']] },
] as const;
