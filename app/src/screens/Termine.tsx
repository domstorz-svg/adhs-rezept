// Termine buchen und ansehen.
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api, ApiError, fmtSlot, type Home } from '../api';
import { AREAS, F } from '../theme';
import { Big, Card, Sign, T, Whose } from '../ui';
import { m } from './Profil';

export type Slot = { id: string; at: string; minutes: number; kind: string; mine: boolean };
export function Slots({ reload, toast, compact }: { reload: () => void; toast: (t: string) => void; compact?: boolean }) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const load = useCallback(() => { api<Slot[]>('/slots').then(setSlots).catch(() => setSlots([])); }, []);
  useEffect(load, [load]);
  const book = async (s: Slot) => {
    try {
      const r = await api<{ orderReturned: boolean }>(`/slots/${s.id}/book`, {});
      toast(r.orderReturned ? 'Termin gebucht. Deine Bestellung liegt wieder bei der Ärztin.' : 'Termin gebucht. Erinnerung am Vortag.');
      load(); reload();
    } catch (e) { toast((e as ApiError).message); load(); }
  };
  if (!slots) return null;
  if (!slots.length) return <T style={m.hint}>Gerade keine freien Termine. Schreib der Praxis eine Nachricht.</T>;
  return (
    <View style={{ gap: 8 }}>
      {slots.slice(0, compact ? 3 : 6).map((s) => (
        <Pressable key={s.id} onPress={() => !s.mine && book(s)} style={m.slot} accessibilityRole="button" accessibilityLabel={`${fmtSlot(s.at)}, Video ${s.minutes} Minuten, ${s.mine ? 'gebucht' : 'buchen'}`}>
          <T style={F.textMed}>{fmtSlot(s.at)}</T>
          <T style={{ color: AREAS.pflaume.bft, ...F.textSemi, fontSize: 16 }}>{s.mine ? '✓ Gebucht' : `Video, ${s.minutes} Min.  ›`}</T>
        </Pressable>
      ))}
    </View>
  );
}

export function Termine({ home, reload, toast }: { home: Home | null; reload: () => void; toast: (t: string) => void }) {
  return (
    <View style={{ gap: 14 }}>
      <Sign glyph="▦" a="pflaume" />
      <Text accessibilityRole="header" style={m.title}>Termine</Text>
      {home?.nextAppointment && (
        <Card a="pflaume">
          <Whose you={false} label="✓ Gebucht" />
          <Big>{fmtSlot(home.nextAppointment.at)}</Big>
          <T style={m.hint}>Video-Kontrolle, {home.nextAppointment.minutes} Minuten. Erinnerung am Vortag und 30 Minuten vorher.</T>
        </Card>
      )}
      <Card plain style={{ paddingHorizontal: 0 }}>
        <T style={m.lbl}>{home?.nextAppointment ? 'Verschieben auf' : 'Freie Video-Kontrollen'}</T>
        <Slots reload={reload} toast={toast} />
      </Card>
    </View>
  );
}
