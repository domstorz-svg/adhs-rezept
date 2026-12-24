// Gemeinsame Typen, Seitenkopf und die vier Bestell-Fragen.
import { Platform, Pressable, Text } from 'react-native';
import { Icon } from '../Icon';
import { C } from '../theme';
import { m } from './styles';

export type Snooze = 'today18' | 'tomorrow_wake' | 'at_home';
export type Tab = 'home' | 'termine' | 'nachrichten' | 'profil';
/** Unterseiten von «Ich»: eine Sache pro Seite. */
export type SubPage = 'verlauf' | 'apotheke' | 'vorrat' | 'autopilot' | 'erinnerungen' | 'einnahme' | 'reise' | 'geraete';
export type View_ = { kind: 'tab' } | { kind: 'sub'; page: SubPage } | { kind: 'flow'; initial?: Record<string, string>; step?: number } | { kind: 'sent' } | { kind: 'picked'; until: string; streak: number };

export const Q = [
  { k: 'Wirkung', t: ['Wie ', 'wirkt', ' dein Medikament gerade?'], o: [['gut', 'Ich komme gut durch den Tag'], ['mittel', 'Hält nicht ganz an'], ['schwach', 'Merke kaum etwas']] },
  { k: 'Nebenwirkungen', t: ['Irgendwelche ', 'Nebenwirkungen?', ''], o: [['keine', 'Alles ruhig'], ['weniger Appetit', ''], ['Schlafprobleme', ''], ['etwas anderes', 'Die Praxis fragt nach']] },
  { k: 'Schlaf', t: ['Wie ', 'schläfst', ' du?'], o: [['gut', ''], ['mittel', ''], ['schlecht', '']] },
  { k: 'Menge', t: ['Für wie ', 'lange?', ''], o: [['1 Monat', 'Standard'], ['3 Monate', 'Meist holst du jeden Monat einen Teil ab. Die Ärztin entscheidet.']] },
] as const;

/** Antworten sind im Vertrag klein geschrieben; auf dem Bildschirm beginnt jede gross. */
export const cap = (s: string | undefined) => (s ? s[0].toUpperCase() + s.slice(1) : '');

/** Neue Seite beginnt oben. Im Web scrollt das Fenster, auf dem Telefon der Scrollbereich. */
type Scroller = { scrollTo: (o: { y: number; animated: boolean }) => void };
let scroller: Scroller | null = null;
export const setScroller = (r: Scroller | null) => { scroller = r; };
export const scrollTop = () => { if (Platform.OS === 'web') window.scrollTo(0, 0); else scroller?.scrollTo({ y: 0, animated: false }); };

export function Back({ label = 'Zurück', onPress }: { label?: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={m.backBtn}>
      <Icon name="zurueck" color={C.wald} size={20} width={2.2} />
      <Text style={m.back}>{label}</Text>
    </Pressable>
  );
}
