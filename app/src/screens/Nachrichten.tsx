// Nachrichten an die Praxis.
import { useCallback, useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { api, ApiError, fmtDate, fmtTime } from '../api';
import { C } from '../theme';
import { Cta, T } from '../ui';
import { m } from './Profil';

export type Msg = { id: string; fromPatient: boolean; body: string; at: string };
export function Nachrichten({ reload, toast }: { reload: () => void; toast: (t: string) => void }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [body, setBody] = useState('');
  const load = useCallback(() => { api<Msg[]>('/messages').then((r) => { setMsgs(r); reload(); }).catch(() => {}); }, [reload]);
  useEffect(load, []);  
  const send = async () => {
    try { await api('/messages', { body }); setBody(''); toast('Gesendet. Die Praxis antwortet hier.'); load(); }
    catch (e) { toast((e as ApiError).message); }
  };
  return (
    <View style={{ gap: 14 }}>
      <Text accessibilityRole="header" style={m.title}>Nachrichten</Text>
      <T style={{ color: C.mutedD }}>Sicher zwischen dir und der Praxis. Kein Gmail, keine Mail.</T>
      <View style={m.compose}>
        <TextInput value={body} onChangeText={setBody} placeholder="Frage an die Praxis" placeholderTextColor="rgba(255,255,255,0.5)" multiline maxLength={2000} style={m.composeInput} accessibilityLabel="Nachricht" />
        <Cta sun label="Senden" onPress={send} disabled={!body.trim()} />
      </View>
      {msgs?.map((x) => (
        <View key={x.id} style={[m.msg, x.fromPatient && { borderColor: C.sun }]}>
          <T style={{ color: C.mutedD, fontSize: 14 }}>{x.fromPatient ? 'Du' : 'Praxis'} · {fmtDate(x.at)} {fmtTime(x.at)}</T>
          <T style={{ color: '#fff' }}>{x.body}</T>
        </View>
      ))}
    </View>
  );
}

/** Tägliche Einnahme-Erinnerung: Uhrzeit (Standard 07:30), optional zweite Dosis. Push ohne Medikamentenname. */
