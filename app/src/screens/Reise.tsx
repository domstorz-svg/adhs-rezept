// Reisen mit Medikament: drei kurze Fragen, dann geht die Anfrage für die Bescheinigung an die Praxis.
// Regeln gemäss Swissmedic, «Reisen mit betäubungsmittelhaltigen Arzneimitteln» (Schengen: ärztliche Bescheinigung, von der Abgabestelle
// beglaubigt, höchstens 30 Tage Bedarf; andere Länder: Auskunft bei der Vertretung des Ziellandes).
import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { api, ApiError, type Home } from '../api';
import { Card, Check, Cta, Dots, Field, T, Tile } from '../ui';
import { Back, scrollTop } from './shared';
import { m } from './styles';

export const SWISSMEDIC = 'https://www.swissmedic.ch/de/product-safety/narcotics/Kranke-Reisende';
const WANN = [['In den nächsten 2 Wochen', 14], ['In 2 bis 4 Wochen', 28], ['Später', 60]] as const;
const DAUER = [['Bis 1 Woche', 7], ['Bis 2 Wochen', 14], ['Bis 30 Tage', 30], ['Länger als 30 Tage', 60]] as const;

export function Reise({ home, onBack, toast }: { home: Home; onBack: () => void; toast: (t: string) => void }) {
  const [step, setStep] = useState(0);
  const [schengen, setSchengen] = useState(true);
  const [land, setLand] = useState('');
  const [askLand, setAskLand] = useState(false);
  const [wann, setWann] = useState<(typeof WANN)[number]>(WANN[0]);
  const [dauer, setDauer] = useState<(typeof DAUER)[number]>(DAUER[0]);
  const [busy, setBusy] = useState(false);
  useEffect(scrollTop, [step]);
  const back = () => { if (step === 0 && askLand) setAskLand(false); else if (step === 0 || step === 4) onBack(); else setStep(step - 1); };
  const ziel = schengen ? 'Schengen-Raum' : land.trim();
  const long = dauer[1] > 30;
  const send = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api('/messages', { body: `Ich reise ins Ausland und brauche die Bescheinigung für mein Medikament.\nZiel: ${ziel}\nAbreise: ${wann[0]}\nDauer: ${dauer[0]}` });
      setStep(4);
    } catch (e) { toast((e as ApiError).message); } finally { setBusy(false); }
  };
  if (step === 4) return (
    <View style={{ alignItems: 'center', gap: 18, paddingTop: 60 }}>
      <Check a="see" />
      <Text accessibilityRole="header" style={m.q}>Angefragt. Fertig.</Text>
      <T style={m.hint}>Die Praxis meldet sich unter «Nachrichten».</T>
      <Cta a="see" label="Zurück" onPress={onBack} />
    </View>
  );
  return (
    <View style={{ gap: 16 }}>
      <View style={m.fhead}><Back onPress={back} /><Dots a="see" total={4} at={step} /></View>
      {step === 0 && !askLand && (
        <>
          <Text accessibilityRole="header" style={m.q}>Wohin <Text style={m.qAccent}>reist</Text> du?</Text>
          <Tile label="Schengen-Raum" sub="Zum Beispiel Italien, Frankreich, Deutschland, Spanien" onPress={() => { setSchengen(true); setStep(1); }} />
          <Tile label="Anderes Land" onPress={() => { setSchengen(false); setAskLand(true); }} />
        </>
      )}
      {step === 0 && askLand && (
        <>
          <Text accessibilityRole="header" style={m.q}>In welches <Text style={m.qAccent}>Land?</Text></Text>
          <Field a="see" value={land} onChangeText={setLand} maxLength={60} autoFocus placeholder="Land" accessibilityLabel="Land" style={{ letterSpacing: 0 }} onSubmitEditing={() => land.trim().length > 1 && setStep(1)} />
          <Cta a="see" label="Weiter" disabled={land.trim().length < 2} onPress={() => setStep(1)} />
        </>
      )}
      {step === 1 && (
        <>
          <Text accessibilityRole="header" style={m.q}>Wann <Text style={m.qAccent}>fährst</Text> du?</Text>
          {WANN.map((w) => <Tile key={w[0]} label={w[0]} onPress={() => { setWann(w); setStep(2); }} />)}
        </>
      )}
      {step === 2 && (
        <>
          <Text accessibilityRole="header" style={m.q}>Wie <Text style={m.qAccent}>lange?</Text></Text>
          {DAUER.map((d) => <Tile key={d[0]} label={d[0]} onPress={() => { setDauer(d); setStep(3); }} />)}
        </>
      )}
      {step === 3 && (
        <>
          <Text accessibilityRole="header" style={m.q}>So <Text style={m.qAccent}>klappt</Text> es</Text>
          <Card a="see">
            {schengen
              ? <T>1. Deine Ärztin stellt die Bescheinigung aus.{'\n'}2. Die Apotheke beglaubigt sie.{'\n'}3. Du nimmst sie zusammen mit dem Medikament mit, höchstens für 30 Tage.</T>
              : <T>1. Frag bei der Botschaft oder dem Konsulat ({ziel}), was erlaubt ist. Manche Länder verlangen eine Bewilligung.{'\n'}2. Deine Ärztin stellt eine Bescheinigung aus.{'\n'}3. Oft gilt: höchstens Bedarf für 30 Tage.</T>}
          </Card>
          {long && <View style={m.alert}><T style={m.alertText}>Länger als 30 Tage: Sprich mit der Praxis, wie du unterwegs versorgt bist.</T></View>}
          {home.supplyDays < wann[1] + Math.min(30, dauer[1]) && <View style={m.alert}><T style={m.alertText}>Dein Vorrat reicht jetzt für {home.supplyDays} Tage. Denk vor der Reise ans Nachbestellen.</T></View>}
          <Cta a="see" label={busy ? 'Wird gesendet …' : 'Bescheinigung anfragen'} hint="Nachricht an die Praxis" onPress={send} disabled={busy} />
          <Cta quiet a="see" label="Regeln bei Swissmedic" onPress={() => { void Linking.openURL(SWISSMEDIC); }} />
        </>
      )}
    </View>
  );
}
