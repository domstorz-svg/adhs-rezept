// Dein Verlauf: vier Wochen Einnahme und die letzten Bestellungen. Leere Tage sind leer, ohne Vorwurf.
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api, fmtDate, type Home, type PatientHistory } from '../api';
import { Icon } from '../Icon';
import { AREAS, C, F, tint } from '../theme';
import { Card, T } from '../ui';
import { m } from './styles';

const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const STATUS: Record<string, string> = { GESENDET: 'Bei der Ärztin', KONTROLLE: 'Wartet auf Termin', FREIGEGEBEN: 'Freigegeben', GEDRUCKT: 'Freigegeben', UNTERSCHRIEBEN: 'Freigegeben', VERSENDET: 'Unterwegs', EINGETROFFEN: 'Bereit', ABGEGEBEN: 'Abgeholt', ABGELEHNT: 'Nicht freigegeben', ZURUECKGEZOGEN: 'Zurückgezogen', VERFALLEN: 'Verfallen' };
const NAME = { taken: 'genommen', skipped: 'ausgelassen', pause: 'Pause laut Plan', none: 'nichts notiert' } as const;

export function Verlauf({ home }: { home: Home }) {
  const [h, setH] = useState<PatientHistory | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { api<PatientHistory>('/history').then(setH).catch(() => setErr(true)); }, []);
  if (err) return <T style={m.hint}>Gerade nicht erreichbar. Versuch es später nochmals.</T>;
  if (!h) return <T style={m.hint}>Einen Moment …</T>;
  const taken = h.days.filter((d) => d.state === 'taken').length;
  const wd = (day: string) => WD[new Date(`${day}T12:00:00Z`).getUTCDay()];
  const { bf } = AREAS.salbei;
  return (
    <>
      <Card a="salbei">
        <T style={m.lbl}>Einnahme, letzte 4 Wochen</T>
        {taken > 0 && <T style={m.sub}>{taken} {taken === 1 ? 'Tag' : 'Tage'} notiert</T>}
        {taken === 0 && <T style={m.hint}>{home.intake.enabled ? 'Mit jedem «Genommen» füllt sich hier ein Tag.' : 'Schalte unter «Ich» die tägliche Einnahme ein, dann füllt sich hier ein Tag nach dem andern.'}</T>}
        <View style={m.dayGrid} accessibilityRole="image" accessibilityLabel={`${taken} von 28 Tagen als genommen notiert. Heute: ${NAME[h.days[27].state]}.`}>
          {h.days.slice(0, 7).map((d) => <View key={`h${d.day}`} style={m.dayCell}><Text style={{ ...F.textMed, fontSize: 14, color: C.sec }}>{wd(d.day)}</Text></View>)}
          {h.days.map((d) => (
            <View key={d.day} style={m.dayCell}>
              <View style={[m.day, d.state === 'taken' ? { backgroundColor: bf } : d.state === 'skipped' ? { borderWidth: 1.5, borderColor: bf } : { backgroundColor: tint(bf, d.state === 'pause' ? 4 : 13) }]}>
                {d.state === 'taken' ? <Icon name="check" color="#fff" size={18} width={2.4} /> : <Text style={{ ...F.text, fontSize: 14, color: C.sec }}>{Number(d.day.slice(8))}</Text>}
              </View>
            </View>
          ))}
        </View>
        <T style={m.hint}>Häkchen: genommen. Kreis: ausgelassen. Sonst nichts notiert.</T>
      </Card>
      <Card a="see">
        <T style={m.lbl}>Letzte Bestellungen</T>
        {!h.orders.length && <T style={m.hint}>Noch keine Bestellung.</T>}
        {h.orders.map((o, i) => (
          <View key={o.id} style={[m.histRow, i === h.orders.length - 1 && { borderBottomWidth: 0 }]}>
            <T style={{ ...F.textMed, fontSize: 18 }}>{fmtDate(o.createdAt)} · {o.months === 3 ? '3 Monate' : '1 Monat'}</T>
            <T style={{ fontSize: 16, color: AREAS.see.bft, ...F.textMed }}>{STATUS[o.status] ?? o.status}{o.pickedUpAt ? ` am ${fmtDate(o.pickedUpAt)}` : ''}</T>
            {Object.keys(o.checkin).length > 0 && <T style={{ fontSize: 16, color: C.sec }}>{Object.entries(o.checkin).map(([k, v]) => `${k}: ${v}`).join(' · ')}</T>}
          </View>
        ))}
      </Card>
      <T style={m.hint}>Praktisch fürs nächste Gespräch mit deiner Ärztin.</T>
    </>
  );
}
