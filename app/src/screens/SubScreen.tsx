// Unterseiten: Zurück, Titel, eine Sache.
import { Text, View } from 'react-native';
import type { Home } from '../api';
import { AnchorSettings, ApothekeSettings, AutopilotSettings, Geraete, IntakeSettings, VorratSettings } from './Einstellungen';
import { Reise } from './Reise';
import { Back, type SubPage } from './shared';
import { m } from './styles';
import { Verlauf } from './Verlauf';

const TITLE: Record<Exclude<SubPage, 'reise'>, string> = {
  verlauf: 'Dein Verlauf', apotheke: 'Apotheke', vorrat: 'Vorrat nachzählen', autopilot: 'Autopilot', erinnerungen: 'Erinnerungen', einnahme: 'Tägliche Einnahme', geraete: 'Geräte',
};

export function SubScreen({ page, home, reload, onBack, onLogout, toast }: { page: SubPage; home: Home; reload: () => void; onBack: () => void; onLogout: () => void; toast: (t: string) => void }) {
  // Reise hat eigene Schritte und darum einen eigenen Kopf.
  if (page === 'reise') return <Reise home={home} onBack={onBack} toast={toast} />;
  const p = { home, reload, toast };
  return (
    <View style={{ gap: 14 }}>
      <Back onPress={onBack} />
      <Text accessibilityRole="header" style={m.title}>{TITLE[page]}</Text>
      {page === 'verlauf' && <Verlauf home={home} />}
      {page === 'apotheke' && <ApothekeSettings reload={reload} onDone={onBack} toast={toast} />}
      {page === 'vorrat' && <VorratSettings {...p} onDone={onBack} />}
      {page === 'autopilot' && <AutopilotSettings {...p} />}
      {page === 'erinnerungen' && <AnchorSettings {...p} />}
      {page === 'einnahme' && <IntakeSettings {...p} />}
      {page === 'geraete' && <Geraete onLogout={onLogout} />}
    </View>
  );
}
