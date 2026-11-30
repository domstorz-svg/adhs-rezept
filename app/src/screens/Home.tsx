// Heute: Vorrat, Autopilot, Einnahme, Notfall.
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { loadDraft, queue, type Draft } from '../outbox';
import { api, ApiError, fmtDate, fmtShort, fmtSlot, fmtTime, fmtWhen, type Home } from '../api';
import { C, F } from '../theme';
import { Big, Card, Chip, Cta, Pills, T, Track, Whose } from '../ui';
import { Q, Snooze, Tab } from './shared';
import { Slots } from './Termine';
import { m } from './Profil';

export function HomeTab({ home, reload, go, onStart, onPicked, onSent, toast }: { home: Home; reload: () => void; go: (t: Tab) => void; onSent: () => void; onStart: (initial?: Record<string, string>, step?: number) => void; onPicked: () => void; toast: (t: string) => void }) {
  const o = home.order;
  const low = home.supplyDays <= home.remindAtDays;
  const [resume, setResume] = useState<Draft | null>(null);
  useEffect(() => { loadDraft().then(setResume).catch(() => {}); }, [home.order?.status]);
  const later = async (preset: Snooze) => {
    try { const r = await api<{ remindAt: string }>('/reminders', { preset }); toast(`Okay. Wir erinnern dich ${fmtShort(r.remindAt)} um ${fmtTime(r.remindAt)}.`); reload(); }
    catch (e) { toast((e as ApiError).message); }
  };
  const laterChips = (
    <View style={m.later}>
      <T style={m.capText}>{home.reminder ? `Erinnerung ${fmtShort(home.reminder)} ${fmtTime(home.reminder)}` : 'Nicht jetzt?'}</T>
      {/* G6: «Später» nur mit konkretem Anker. */}
      <Chip label="Heute 18:00" onPress={() => later('today18')} />
      <Chip label="Morgen nach dem Aufstehen" onPress={() => later('tomorrow_wake')} />
      <Chip label="Wenn ich zu Hause bin" onPress={() => later('at_home')} />
    </View>
  );
  const pickup = async () => { try { await api('/orders/current/pickup', {}); onPicked(); } catch (e) { toast((e as ApiError).message); } };

  const [sending, setSending] = useState(false);
  const sendPrepared = async () => {
    if (sending) return;
    setSending(true);
    try { await api('/orders/current/send', {}); onSent(); } catch (e) { toast((e as ApiError).message); reload(); } finally { setSending(false); }
  };
  let card;
  if (o?.status === 'VORBEREITET' && o.prepared && !o.prepared.needsCheckin) {
    // Autopilot: fertig vorbereitet, ein Tipp genügt (G7 Vorbelegung, G2 nichts merken).
    const prev = o.prepared.checkin ?? {};
    card = (
      <Card>
        <Whose you label="Du bist dran · 1 Tipp" />
        <Big>Neues Rezept <Text style={{ color: C.forest3 }}>vorbereitet</Text></Big>
        <T style={m.hint}>{home.medication.name} wie bisher, {home.pharmacy}. Noch {home.supplyDays} Tage Vorrat, bis {fmtShort(home.supplyUntil)}</T>
        <Pills days={home.supplyDays} low />
        <Cta sun label={sending ? 'Wird gesendet …' : 'Passt, senden'} hint="an deine Ärztin" onPress={sendPrepared} disabled={sending} />
        <Pressable accessibilityRole="button" onPress={() => onStart({ ...prev, Menge: o.months === 3 ? '3 Monate' : '1 Monat' })} style={m.linkBtn}>
          <T style={m.link}>Etwas ändern</T>
        </Pressable>
        {laterChips}
      </Card>
    );
  } else if (!o || ['ABGEGEBEN', 'ABGELEHNT', 'ZURUECKGEZOGEN', 'VERFALLEN', 'VORBEREITET'].includes(o.status)) {
    card = (
      <Card>
        <Whose you={low} label={low ? 'Du bist dran' : 'Alles im Lot'} />
        {/* G3: Datum mit Wochentag; «etwa», wenn länger nicht gezählt (ehrliche Unsicherheit). */}
        <Big>Dein Vorrat reicht bis <Text style={{ color: C.forest3 }}>{home.supplyUncertainDays > 0 ? 'etwa ' : ''}{fmtShort(home.supplyUntil)}</Text></Big>
        <Pills days={home.supplyDays} low={low} />
        <View style={m.cap}><T style={m.capText}>{home.supplyDays} Tage · {home.medication.tabletsLeft} Tabletten</T><T style={m.capText}>{home.medication.name.split(' ')[0]}</T></View>
        {home.supplyDays <= 3 && <T style={{ fontFamily: F.textSemi, color: C.ink }}>Kein Problem. Wir machen es jetzt schnell.</T>}
        {(low || o?.status === 'VORBEREITET') && <Cta label="Nachbestellen" hint={`${Q.length} kurze Fragen`} onPress={() => onStart()} />}
        {low && (
          laterChips
        )}
        {!low && <T style={m.hint}>Wir erinnern dich, wenn noch {home.remindAtDays} Tage übrig sind.</T>}
        {o?.status === 'ABGELEHNT' && <Pressable onPress={() => go('nachrichten')} style={m.alert}><T style={{ color: '#6b4a00' }}>Die Praxis möchte kurz mit dir sprechen und ruft heute an. Ihre Nachricht liegt unter «Nachrichten».</T></Pressable>}
      </Card>
    );
  } else if (o.status === 'KONTROLLE') {
    card = (
      <Card>
        <Whose you />
        <Big>Kurz sehen, dann gibt es <Text style={{ color: C.forest3 }}>das Rezept.</Text></Big>
        <T style={m.hint}>Wähle einen Termin. Ein Tipp genügt.</T>
        <Slots reload={reload} toast={toast} compact />
      </Card>
    );
  } else if (o.status === 'EINGETROFFEN') {
    card = (
      <Card>
        <Whose you />
        <Big>Liegt bereit in der <Text style={{ color: C.forest3 }}>{home.pharmacy}</Text>.</Big>
        <Track status={o.status} timeline={o.timeline} />
        <Cta sun label="Abgeholt" hint="Vorrat auffüllen" onPress={pickup} />
      </Card>
    );
  } else {
    const txt: Record<string, string> = { GESENDET: 'Deine Ärztin schaut sich die Bestellung an.', FREIGEGEBEN: 'Freigegeben. Das Rezept wird gedruckt.', GEDRUCKT: 'Freigegeben. Das Rezept wird unterschrieben.', UNTERSCHRIEBEN: 'Unterschrieben. Das Rezept geht heute an die Apotheke.', VERSENDET: 'Das Rezept ist unterwegs zu deiner Apotheke.' };
    card = (
      <Card>
        <Whose you={false} />
        <Big>{txt[o.status]}</Big>
        <Track status={o.status} timeline={o.timeline} />
        {o.timeline?.delayed
          ? <T style={m.hint}>Dauert gerade länger als üblich. Du musst nichts tun, die Praxis ist dran.</T>
          : o.timeline?.readyBy ? <T style={{ fontFamily: F.textSemi, color: C.ink }}>Bereit meist bis {fmtWhen(o.timeline.readyBy)}.</T> : null}
        {o.emergency && <View style={m.alert}><T style={{ color: '#6b4a00' }}>Die Praxis weiss Bescheid und ruft dich heute zurück. Sie sagt dir, wie du heute zu deinem Medikament kommst.</T></View>}
        <T style={m.hint}>Du musst nichts tun. Du bekommst eine Mitteilung, sobald es bereitliegt.</T>
      </Card>
    );
  }

  const showEmergency = home.emergencyAvailable && !o?.emergency && (!o || ['VORBEREITET', 'GESENDET', 'KONTROLLE', 'ABGEGEBEN', 'ABGELEHNT', 'ZURUECKGEZOGEN', 'VERFALLEN'].includes(o.status));
  return (
    <View style={{ gap: 14 }}>
      {resume && (!o || ['ABGEGEBEN', 'ABGELEHNT', 'ZURUECKGEZOGEN', 'VERFALLEN', 'VORBEREITET'].includes(o.status)) && (
        <Pressable accessibilityRole="button" onPress={() => onStart(resume.draft, resume.step)} style={m.resume}>
          <T style={{ fontFamily: F.textSemi, color: C.sunInk }}>Weitermachen, wo du warst · Frage {Math.min(resume.step + 1, Q.length)} von {Q.length}</T>
        </Pressable>
      )}
      <View style={m.greet}>
        <T style={{ color: C.mutedD }}>{greeting()}, {home.firstName}</T>
        {/* G10: «Tage gut versorgt» fällt nie auf 0. Nach einer Lücke: neuer Abschnitt, die Summe bleibt. */}
        {home.care.totalDays > 0 && (
          <View style={m.streak}><View style={m.streakDot} />
            <T style={{ color: '#fff', fontSize: 14 }}>{home.care.newSection ? `Neuer Abschnitt seit ${fmtShort(home.care.since)} · insgesamt ` : ''}{home.care.totalDays} {home.care.totalDays === 1 ? 'Tag' : 'Tage'} gut versorgt</T>
          </View>
        )}
      </View>
      {home.intake.enabled && home.intake.doses.length > 0 && <Intake home={home} reload={reload} toast={toast} />}
      {card}
      {showEmergency && <Emergency reload={reload} toast={toast} />}
      {home.supplyCheck.due && (!o || ['ABGEGEBEN', 'ABGELEHNT', 'ZURUECKGEZOGEN', 'VERFALLEN'].includes(o.status)) && <SupplyCheck home={home} reload={reload} toast={toast} />}
      <Pressable style={m.mini} onPress={() => go('termine')} accessibilityRole="button">
        <View><T style={{ color: '#fff' }}>Nächste Kontrolle</T><T style={m.miniSub}>{home.nextAppointment ? `Gebucht: ${fmtSlot(home.nextAppointment.at)}` : home.controlDueBy ? `${home.controlDue ? 'fällig seit' : 'fällig bis'} ${fmtDate(home.controlDueBy)}` : 'Termin buchen'}</T></View>
        <Text aria-hidden accessibilityElementsHidden importantForAccessibility="no" style={m.arrow}>›</Text>
      </Pressable>
      <Pressable style={m.mini} onPress={() => go('nachrichten')} accessibilityRole="button">
        <View><T style={{ color: '#fff' }}>Nachrichten</T><T style={m.miniSub}>{home.unreadMessages ? `${home.unreadMessages} neu von der Praxis` : 'Nichts Neues'}</T></View>
        <Text aria-hidden accessibilityElementsHidden importantForAccessibility="no" style={m.arrow}>›</Text>
      </Pressable>
      <Text style={m.demo}>Demo · erfundene Beispieldaten</Text>
    </View>
  );
}

/** Wöchentliche Mini-Frage: «Stimmt es noch?» – Ja oder mit Plus/Minus korrigieren, ohne Tastatur (G2, G11). */
export function SupplyCheck({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const [count, setCount] = useState<number | null>(null);
  const shown = count ?? home.supplyCheck.tablets;
  const confirm = async () => { try { await api('/supply/confirm', {}); toast('Danke. Vorrat bestätigt.'); reload(); } catch (e) { toast((e as ApiError).message); } };
  const save = async () => { try { await api('/supply', { tabletsLeft: shown }); toast('Danke. Vorrat aktualisiert.'); setCount(null); reload(); } catch (e) { toast((e as ApiError).message); } };
  return (
    <Card>
      <T style={m.lbl}>Kurz nachzählen</T>
      <Text accessibilityRole="header" style={[m.q, { color: C.ink, fontSize: 24, lineHeight: 28 }]}>Stimmt es noch? {count === null ? `${home.supplyCheck.tablets} Tabletten` : ''}</Text>
      {count === null ? (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Cta label="Ja" onPress={confirm} /></View>
          <View style={{ flex: 1 }}><Cta sun label="Korrigieren" onPress={() => setCount(home.supplyCheck.tablets)} /></View>
        </View>
      ) : (
        <>
          <Stepper value={shown} onChange={setCount} />
          <Cta label="Speichern" hint={`${shown} Tabletten`} onPress={save} />
        </>
      )}
    </Card>
  );
}

/** Grosse Plus/Minus-Knöpfe (≥ 48 px), keine Tastatur nötig. */
export function Stepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'center' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Eine Tablette weniger" onPress={() => onChange(Math.max(0, value - 1))} style={m.stepBtn}><Text style={m.stepBtnTxt}>−</Text></Pressable>
      <Text accessibilityLabel={`${value} Tabletten`} style={[m.q, { color: C.ink, minWidth: 72, textAlign: 'center' }]}>{value}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Eine Tablette mehr" onPress={() => onChange(Math.min(1000, value + 1))} style={m.stepBtn}><Text style={m.stepBtnTxt}>+</Text></Pressable>
    </View>
  );
}

/** Einmalig nach der Aktivierung: Autopilot wählen (Standard an, Schwelle 7–14 Tage). */
export function AutopilotSetup({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const [days, setDays] = useState(home.autopilot.days);
  const choose = async (on: boolean) => {
    try { await api('/settings', { autopilot: on, autopilotDays: days }); reload(); } catch (e) { toast((e as ApiError).message); }
  };
  return (
    <View style={{ gap: 16, paddingTop: 12 }}>
      <Text accessibilityRole="header" style={m.q}>Soll die App dein Rezept <Text style={{ fontFamily: F.displayBold, color: C.sun }}>vorbereiten?</Text></Text>
      <T style={{ color: C.mutedD }}>Wenn noch {days} Tage übrig sind, liegt die Bestellung fertig bereit. Du bestätigst mit einem Tipp. Deine Ärztin entscheidet wie immer selbst.</T>
      <Card>
        <T style={m.lbl}>Vorbereiten, wenn noch so viele Tage übrig sind</T>
        <DayStepper value={days} onChange={setDays} />
      </Card>
      <Cta sun label="Ja, so machen" hint="empfohlen" onPress={() => choose(true)} />
      <Pressable accessibilityRole="button" onPress={() => choose(false)} style={m.linkBtn}><T style={[m.link, { color: '#fff' }]}>Lieber selbst bestellen</T></Pressable>
      <T style={{ color: C.mutedD, fontSize: 14 }}>Jederzeit änderbar unter «Ich».</T>
    </View>
  );
}

/** Schwelle 7–14 Tage mit grossen Plus/Minus-Knöpfen. */
export function DayStepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'center' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Einen Tag weniger" disabled={value <= 7} onPress={() => onChange(Math.max(7, value - 1))} style={[m.stepBtn, value <= 7 && { opacity: 0.4 }]}><Text style={m.stepBtnTxt}>−</Text></Pressable>
      <Text accessibilityLabel={`${value} Tage`} style={[m.q, { color: C.ink, minWidth: 110, textAlign: 'center' }]}>{value} Tage</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Einen Tag mehr" disabled={value >= 14} onPress={() => onChange(Math.min(14, value + 1))} style={[m.stepBtn, value >= 14 && { opacity: 0.4 }]}><Text style={m.stepBtnTxt}>+</Text></Pressable>
    </View>
  );
}

/** Tägliche Einnahme: ein Tipp «Genommen», der Vorrat zählt mit. Keine Schuld-Texte: offen ist einfach offen. */
export function Intake({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const open = home.intake.doses.find((d) => d.state === 'open');
  const [busy, setBusy] = useState(false);
  const note = async (taken: boolean) => {
    if (!open || busy) return;
    setBusy(true);
    try {
      await api('/intake', { dose: open.dose, taken });
      toast(taken ? 'Danke. Notiert.' : 'Okay, notiert. Die Tablette bleibt im Vorrat.');
      reload();
    } catch (e) { toast((e as ApiError).message); } finally { setBusy(false); }
  };
  if (!open) {
    return (
      <View style={m.intakeDone} accessibilityRole="text">
        <T style={{ color: '#fff' }}>✓ Heute notiert</T>
      </View>
    );
  }
  const label = home.intake.doses.length > 1 ? (open.dose === 1 ? 'Erste Einnahme' : 'Zweite Einnahme') : 'Heute';
  return (
    <Card>
      <T style={m.lbl}>{label}{open.time ? ` · ${open.time}` : ''}</T>
      <Cta sun label={busy ? 'Wird notiert …' : 'Genommen'} hint="Vorrat zählt mit" onPress={() => note(true)} disabled={busy} />
      <Pressable accessibilityRole="button" onPress={() => note(false)} style={m.linkBtn}><T style={m.link}>Heute ausgelassen</T></Pressable>
    </Card>
  );
}

/** Notfall-Knopf: ruhig, ohne Rot, ohne Scham (Kern 7). Erscheint erst unter 4 Tagen Vorrat. */
export function Emergency({ reload, toast }: { reload: () => void; toast: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  const press = async () => {
    if (busy) return;
    setBusy(true);
    try { await api('/orders/emergency', {}); toast('Die Praxis weiss Bescheid und ruft dich heute zurück.'); reload(); }
    catch (e) {
      if ((e as ApiError).status === 0) { await queue('/orders/emergency', {}); toast('Keine Verbindung. Deine Anfrage ist gespeichert, wir senden automatisch.'); }
      else toast((e as ApiError).message);
    } finally { setBusy(false); }
  };
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Die Praxis ruft dich heute zurück" onPress={press} disabled={busy} style={({ pressed }) => [m.emergency, pressed && { opacity: 0.8 }]}>
      <View style={{ flex: 1 }}>
        <T style={{ color: '#fff', fontFamily: F.textSemi, fontSize: 17 }}>Ich habe fast nichts mehr</T>
        <T style={{ color: C.mutedD, fontSize: 14.5 }}>Ich brauche es schnell. Die Praxis ruft dich heute zurück.</T>
      </View>
      <Text aria-hidden accessibilityElementsHidden importantForAccessibility="no" style={m.arrow}>›</Text>
    </Pressable>
  );
}

export function greeting() {
  const h = Number(fmtTime(new Date()).slice(0, 2));
  return h >= 5 && h < 11 ? 'Guten Morgen' : h >= 17 && h < 23 ? 'Guten Abend' : 'Hallo';
}
