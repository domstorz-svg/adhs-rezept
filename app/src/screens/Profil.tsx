// «Ich»: Überblick mit den aktuellen Werten. Jede Zeile führt auf eine eigene, kurze Seite.
import { Text, View } from 'react-native';
import type { Home } from '../api';
import { Big, Card, Link, Sign, T, Wide } from '../ui';
import type { SubPage } from './shared';
import { m } from './styles';

const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

export function Profil({ home, sub, onLogout }: { home: Home; sub: (p: SubPage) => void; onLogout: () => void }) {
  const { medication: med, autopilot, anchors, intake } = home;
  return (
    <View style={{ gap: 10 }}>
      <Sign icon="ich" a="schiefer" />
      <Text accessibilityRole="header" style={m.title}>Ich</Text>
      <Card a="schiefer">
        <T style={m.lbl}>Mein Medikament</T>
        <Big>{med.name}</Big>
        <T style={m.hint}>{med.dose}{med.pauseWeekdays.length ? ` · Pause: ${med.pauseWeekdays.map((d) => WD[d]).join(', ')}` : ''} · {home.doctor}</T>
      </Card>
      <Wide a="salbei" icon="verlauf" label="Dein Verlauf" sub="Einnahme und Bestellungen" onPress={() => sub('verlauf')} />
      <Wide a="salbei" icon="pille" label="Tägliche Einnahme" sub={intake.enabled ? `Erinnerung ${[intake.time1, intake.time2].filter(Boolean).join(' und ')}` : 'Aus'} onPress={() => sub('einnahme')} />
      <Wide a="gold" icon="zaehlen" label="Vorrat nachzählen" sub={`${med.tabletsLeft} Tabletten`} onPress={() => sub('vorrat')} />
      <Wide a="see" icon="autopilot" label="Autopilot" sub={autopilot.on ? `An, bei ${autopilot.days} Tagen Vorrat` : 'Aus'} onPress={() => sub('autopilot')} />
      <Wide a="see" icon="apotheke" label="Apotheke" sub={home.pharmacy} onPress={() => sub('apotheke')} />
      <Wide a="see" icon="reise" label="Reisen" sub="Bescheinigung anfragen" onPress={() => sub('reise')} />
      <Wide a="schiefer" icon="glocke" label="Erinnerungen" sub={`${anchors.wake} oder ${anchors.home}`} onPress={() => sub('erinnerungen')} />
      <Wide a="schiefer" icon="geraet" label="Geräte" sub="Telefon weg? Hier abmelden" onPress={() => sub('geraete')} />
      <Link a="schiefer" label="App sperren" onPress={onLogout} />
    </View>
  );
}
