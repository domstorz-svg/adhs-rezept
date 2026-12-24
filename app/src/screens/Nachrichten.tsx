// Nachrichten an die Praxis: das Neueste zuoberst, wie ein Gespräch.
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api, ApiError, fmtShort, fmtTime } from '../api';
import { AREAS, C, F } from '../theme';
import { Cta, Field, Sign, T, Wide } from '../ui';
import type { SubPage } from './shared';
import { m } from './styles';

export type Msg = { id: string; fromPatient: boolean; body: string; at: string };
export function Nachrichten({ reload, sub, toast }: { reload: () => void; sub: (p: SubPage) => void; toast: (t: string) => void }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api<Msg[]>('/messages').then((r) => { setMsgs(r); reload(); }).catch((e) => { setMsgs((x) => x ?? []); toast((e as ApiError).message); }); }, [reload]);
  useEffect(load, []);
  const send = async () => {
    if (busy) return;
    setBusy(true);
    try { await api('/messages', { body }); setBody(''); toast('Gesendet. Die Praxis antwortet hier.'); load(); }
    catch (e) { toast((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <View style={{ gap: 14 }}>
      <Sign icon="nachrichten" />
      <Text accessibilityRole="header" style={m.title}>Nachrichten</Text>
      <T style={m.hint}>Sicher zwischen dir und der Praxis.</T>
      <View style={m.compose}>
        <Field value={body} onChangeText={setBody} placeholder="Deine Frage an die Praxis" multiline maxLength={2000} style={m.composeInput} accessibilityLabel="Nachricht" />
        <Cta label={busy ? 'Wird gesendet …' : 'Senden'} onPress={send} disabled={!body.trim() || busy} />
      </View>
      {/* Häufige Anliegen brauchen keinen Text. */}
      <Wide a="see" icon="reise" label="Ich reise ins Ausland" sub="Bescheinigung anfragen" onPress={() => sub('reise')} />
      <Wide a="salbei" icon="apotheke" label="Andere Apotheke" sub="Selbst wechseln" onPress={() => sub('apotheke')} />
      {msgs?.length === 0 && <T style={m.hint}>Noch keine Nachrichten.</T>}
      {msgs?.map((x) => (
        <View key={x.id} style={x.fromPatient ? m.bubbleMe : m.bubblePraxis}>
          <T style={{ color: x.fromPatient ? C.sec : AREAS.wald.bft, fontSize: 15, ...(x.fromPatient ? F.text : F.textSemi) }}>{x.fromPatient ? 'Du' : 'Praxis'} · {fmtShort(x.at)} {fmtTime(x.at)}</T>
          <T style={{ fontSize: 18 }}>{x.body}</T>
        </View>
      ))}
    </View>
  );
}
