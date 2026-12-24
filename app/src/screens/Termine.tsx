// Termine buchen und ansehen.
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api, ApiError, fmtSlot, type Home } from '../api';
import { AREAS, F } from '../theme';
import { Big, Card, Link, Sign, T, Whose } from '../ui';
import { Icon } from '../Icon';
import { m } from './styles';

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
  const free = slots.filter((s) => !s.mine);
  if (!free.length) return <T style={m.hint}>Gerade keine freien Termine. Schreib der Praxis eine Nachricht.</T>;
  return (
    <View style={{ gap: 8 }}>
      {free.slice(0, compact ? 3 : 6).map((s) => (
        <Pressable key={s.id} onPress={() => book(s)} style={m.slot} accessibilityRole="button" accessibilityLabel={`${fmtSlot(s.at)}, Video ${s.minutes} Minuten, buchen`}>
          <T style={{ ...F.textMed, flexGrow: 1 }}>{fmtSlot(s.at)}</T>
          <T style={{ color: AREAS.pflaume.bft, ...F.textSemi, fontSize: 16 }}>{`Video, ${s.minutes} Min.`}</T>
          <Icon name="winkel" color={AREAS.pflaume.bft} size={18} width={2.2} />
        </Pressable>
      ))}
    </View>
  );
}

export function Termine({ home, reload, toast }: { home: Home | null; reload: () => void; toast: (t: string) => void }) {
  const [version, setVersion] = useState(0);
  const cancel = async () => {
    try {
      const r = await api<{ orderWaiting: boolean }>('/slots/cancel', {});
      toast(r.orderWaiting ? 'Abgesagt. Deine Bestellung wartet auf einen neuen Termin.' : 'Termin abgesagt.');
    } catch (e) { toast((e as ApiError).message); }
    setVersion((v) => v + 1); reload();
  };
  return (
    <View style={{ gap: 14 }}>
      <Sign icon="termine" a="pflaume" />
      <Text accessibilityRole="header" style={m.title}>Termine</Text>
      {home?.nextAppointment && (
        <Card a="pflaume">
          <Whose you={false} icon="check" label="Gebucht" />
          <Big>{fmtSlot(home.nextAppointment.at)}</Big>
          <T style={m.hint}>Video-Kontrolle, {home.nextAppointment.minutes} Minuten. Erinnerung am Vortag und 30 Minuten vorher.</T>
          <Cancel onYes={cancel} />
        </Card>
      )}
      <Card plain style={{ paddingHorizontal: 0 }}>
        <T style={m.lbl}>{home?.nextAppointment ? 'Verschieben auf' : 'Freie Video-Kontrollen'}</T>
        <Slots key={version} reload={reload} toast={toast} />
      </Card>
    </View>
  );
}

function Cancel({ onYes }: { onYes: () => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <Link a="pflaume" label="Absagen" onPress={() => setAsk(true)} />;
  return (
    <View style={m.pair}>
      <Link a="pflaume" label="Ja, absagen" onPress={onYes} />
      <Link a="pflaume" label="Nein, behalten" onPress={() => setAsk(false)} />
    </View>
  );
}
