// Bestellen: vier Fragen, Zusammenfassung, Bestätigung.
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { clearDraft, queue, saveDraft } from '../outbox';
import { api, ApiError, type Home } from '../api';
import { C, F } from '../theme';
import { Icon } from '../Icon';
import { Check, Cta, Dots, T, Tile } from '../ui';
import { Back, Q, cap, scrollTop } from './shared';
import { m } from './styles';

export function Flow({ home, initial, startStep, onCancel, onSent, toast }: { home: Home; initial?: Record<string, string>; startStep?: number; onCancel: () => void; onSent: () => void; toast: (t: string) => void }) {
  // «Etwas ändern» beim Autopiloten: Antworten vorbelegt, direkt die Zusammenfassung (jede Zeile antippbar).
  const [step, setStep] = useState(startStep ?? (initial ? Q.length : 0));
  const [draft, setDraft] = useState<Record<string, string>>(initial ?? {});
  const [busy, setBusy] = useState(false);
  const advancing = useRef(false); // Doppeltipp darf keine Frage überspringen
  const editing = useRef(false); // aus der Zusammenfassung geändert: danach direkt zurück dorthin
  const pick = (k: string, v: string) => {
    if (advancing.current) return;
    advancing.current = true;
    setDraft({ ...draft, [k]: v });
    setTimeout(() => {
      const back = editing.current; // vor dem Zurücksetzen lesen (der Updater läuft erst beim Rendern)
      editing.current = false;
      setStep((s) => (back ? Q.length : s + 1));
      advancing.current = false;
    }, 320);
  };
  // G13: halbe Bestellung bleibt 48 h gespeichert, die App öffnet genau dort.
  useEffect(() => { if (Object.keys(draft).length) void saveDraft(step, draft); }, [step, draft]);
  useEffect(scrollTop, [step]);
  const send = async () => {
    setBusy(true);
    const body = { Wirkung: draft.Wirkung, Nebenwirkungen: draft.Nebenwirkungen, Schlaf: draft.Schlaf, months: draft.Menge === '3 Monate' ? 3 : 1 };
    try {
      await api('/orders', body);
      await clearDraft();
      onSent();
    } catch (e) {
      if ((e as ApiError).status === 0) {
        await queue('/orders', body);
        await clearDraft();
        toast('Keine Verbindung. Deine Antworten sind gespeichert, wir senden automatisch.');
        onSent();
      } else toast((e as ApiError).message);
    } finally { setBusy(false); }
  };
  return (
    <View style={{ gap: 16 }}>
      <View style={m.fhead}>
        <Back label={step ? 'Zurück' : 'Abbrechen'} onPress={() => { if (editing.current) { editing.current = false; setStep(Q.length); } else if (step === 0) { void clearDraft(); onCancel(); } else setStep(step - 1); }} />
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          <Dots a="see" total={Q.length + 1} at={step} />
          <Text style={m.stepTxt}>{step < Q.length ? `Frage ${step + 1} von ${Q.length}` : 'Fast fertig'}</Text>
        </View>
      </View>
      {step < Q.length ? (
        <>
          <Text accessibilityRole="header" style={m.q}>{Q[step].t[0]}<Text style={m.qAccent}>{Q[step].t[1]}</Text>{Q[step].t[2]}</Text>
          <View style={{ gap: 10 }}>
            {Q[step].o.map(([v, sub]) => <Tile key={v} label={cap(v)} sub={sub || undefined} selected={draft[Q[step].k] === v} onPress={() => pick(Q[step].k, v)} />)}
          </View>
        </>
      ) : (
        <>
          <Text accessibilityRole="header" style={m.q}>Alles <Text style={m.qAccent}>richtig?</Text></Text>
          <View style={m.sum}>
            <Row k="Medikament" v={`${home.medication.name}, ${home.medication.dose}`} />
            {Q.map((q, i) => <Row key={q.k} k={q.k} v={cap(draft[q.k])} onEdit={() => { editing.current = true; setStep(i); }} />)}
            <Row k="Apotheke" v={home.pharmacy} last />
          </View>
          <T style={m.hint}>Antippen, um eine Antwort zu ändern.</T>
          <Cta a="see" label={busy ? 'Wird gesendet …' : 'Senden'} hint="an deine Ärztin" onPress={send} disabled={busy} />
        </>
      )}
    </View>
  );
}

export function Row({ k, v, last, onEdit }: { k: string; v: string; last?: boolean; onEdit?: () => void }) {
  const inner = <><T style={{ color: C.sec, fontSize: 17 }}>{k}</T><T style={{ ...F.textMed, fontSize: 17, flexShrink: 1, textAlign: 'right', marginLeft: 'auto' }}>{v}</T>{onEdit && <Icon name="winkel" color={C.sec} size={16} width={2.2} />}</>;
  if (onEdit) return <Pressable accessibilityRole="button" accessibilityLabel={`${k}: ${v}. Ändern`} onPress={onEdit} style={[m.row, { minHeight: 48, alignItems: 'center', gap: 8 }, last && { borderBottomWidth: 0 }]}>{inner}</Pressable>;
  return <View style={[m.row, last && { borderBottomWidth: 0 }]}>{inner}</View>;
}

export function Done({ title, text, onHome }: { title: React.ReactNode; text: string; onHome: () => void }) {
  return (
    <View style={{ alignItems: 'center', gap: 18, paddingTop: 60 }}>
      <Check />
      <Text accessibilityRole="header" style={[m.q, { textAlign: 'center' }]}>{title}</Text>
      <T style={[m.hint, { maxWidth: 300 }]}>{text}</T>
      <View style={{ marginTop: 10 }}><Cta label="Zur Übersicht" onPress={onHome} /></View>
    </View>
  );
}
