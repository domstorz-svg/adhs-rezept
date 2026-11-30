import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { clearBadge, onPush, registerPush } from './push';
import { clearDraft, flush, loadDraft, queue, saveDraft, type Draft } from './outbox';
import { api, ApiError, fmtDate, fmtShort, fmtSlot, fmtTime, fmtWhen, type Home } from './api';
import { C, F } from './theme';
import { Big, Card, Check, Chip, Cta, Dots, Pills, T, Tile, Track, Whose } from './ui';

type Snooze = 'today18' | 'tomorrow_wake' | 'at_home';
type Tab = 'home' | 'termine' | 'nachrichten' | 'profil';
type View_ = { kind: 'tab' } | { kind: 'flow'; initial?: Record<string, string>; step?: number } | { kind: 'sent' } | { kind: 'picked'; until: string; streak: number };

const Q = [
  { k: 'Wirkung', t: ['Wie ', 'wirkt', ' dein Medikament gerade?'], o: [['gut', 'Ich komme gut durch den Tag'], ['mittel', 'Hält nicht ganz an'], ['schwach', 'Merke kaum etwas']] },
  { k: 'Nebenwirkungen', t: ['Irgendwelche ', 'Nebenwirkungen?', ''], o: [['keine', 'Alles ruhig'], ['weniger Appetit', ''], ['Schlafprobleme', ''], ['etwas anderes', 'Die Praxis fragt nach']] },
  { k: 'Schlaf', t: ['Wie ', 'schläfst', ' du?'], o: [['gut', ''], ['mittel', ''], ['schlecht', '']] },
  { k: 'Menge', t: ['Für wie ', 'lange?', ''], o: [['1 Monat', 'Standard'], ['3 Monate', 'Teilbezug in der Apotheke, die Ärztin entscheidet']] },
] as const;

export function Main({ onLogout, toast }: { onLogout: () => void; toast: (t: string) => void }) {
  const [tab, setTab] = useState<Tab>('home');
  const [view, setView] = useState<View_>({ kind: 'tab' });
  const [home, setHome] = useState<Home | null>(null);

  const load = useCallback((background = false) => { api<Home>('/home', undefined, true, background).then(setHome).catch(() => {}); }, []);
  useEffect(() => {
    load();
    // Telefon: Push ohne Inhalt löst das Neuladen aus, dazu beim Zurückkehren in die App. Web-Vorschau: alle 30 s.
    void registerPush();
    void clearBadge();
    // Gespeicherte Bestellung (ohne Verbindung) automatisch senden.
    const retry = () => { void flush().then((sent) => { if (sent) { toast('Gespeicherte Bestellung gesendet.'); load(); } }); };
    retry();
    const ob = setInterval(retry, 30_000);
    const off = onPush(() => load());
    const st = AppState.addEventListener('change', (s) => { if (s === 'active') { load(); void clearBadge(); } });
    const t = Platform.OS === 'web' ? setInterval(() => load(true), 30_000) : undefined;
    return () => { off(); st.remove(); if (t) clearInterval(t); clearInterval(ob); };
  }, [load]);

  const go = (t: Tab) => { setTab(t); setView({ kind: 'tab' }); };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={m.scroll} keyboardShouldPersistTaps="handled">
        {view.kind === 'tab' && home && !home.autopilot.chosen && <AutopilotSetup home={home} reload={load} toast={toast} />}
        {view.kind === 'flow' && home && <Flow home={home} initial={view.initial} startStep={view.step} onCancel={() => setView({ kind: 'tab' })} onSent={() => { setView({ kind: 'sent' }); load(); }} toast={toast} />}
        {view.kind === 'sent' && (
          <Done title={<>Gesendet. <Text style={{ color: C.sun }}>Fertig.</Text></>} text="Du musst jetzt nichts mehr tun. Wir melden uns, sobald es weitergeht." onHome={() => go('home')} />
        )}
        {view.kind === 'picked' && (
          <Done title={<>Vorrat bis <Text style={{ color: C.sun }}>{fmtShort(view.until)}</Text></>} text={`${view.streak} Tage gut versorgt. Wir erinnern dich rechtzeitig an die nächste Bestellung.`} onHome={() => go('home')} />
        )}
        {view.kind === 'tab' && home?.autopilot.chosen && tab === 'home' && <HomeTab home={home} reload={load} go={go} toast={toast}
          onStart={(initial, step) => setView({ kind: 'flow', initial, step })}
          onSent={() => { setView({ kind: 'sent' }); load(); }}
          onPicked={async () => { const h = await api<Home>('/home'); setHome(h); setView({ kind: 'picked', until: h.supplyUntil, streak: h.care.totalDays }); }} />}
        {view.kind === 'tab' && tab === 'termine' && <Termine home={home} reload={load} toast={toast} />}
        {view.kind === 'tab' && tab === 'nachrichten' && <Nachrichten reload={load} toast={toast} />}
        {view.kind === 'tab' && tab === 'profil' && home && <Profil home={home} reload={load} onLogout={onLogout} toast={toast} />}
      </ScrollView>
      {view.kind === 'tab' && home?.autopilot.chosen && (
        <View style={m.tabbar} accessibilityRole="tablist">
          {([['home', 'Heute', '◷'], ['termine', 'Termine', '▦'], ['nachrichten', 'Nachrichten', '✉'], ['profil', 'Ich', '◉']] as const).map(([k, label, icon]) => (
            <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: tab === k }} onPress={() => go(k)} style={m.tabBtn}>
              <Text aria-hidden accessibilityElementsHidden importantForAccessibility="no" style={[m.tabIcon, tab === k && { color: C.sun }]}>{icon}</Text>
              <Text style={[m.tabText, tab === k && { color: C.sun, fontFamily: F.textSemi }]}>
                {label}{k === 'nachrichten' && home?.unreadMessages ? ` (${home.unreadMessages})` : ''}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function HomeTab({ home, reload, go, onStart, onPicked, onSent, toast }: { home: Home; reload: () => void; go: (t: Tab) => void; onSent: () => void; onStart: (initial?: Record<string, string>, step?: number) => void; onPicked: () => void; toast: (t: string) => void }) {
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
function AutopilotSetup({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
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
function DayStepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'center' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Einen Tag weniger" disabled={value <= 7} onPress={() => onChange(Math.max(7, value - 1))} style={[m.stepBtn, value <= 7 && { opacity: 0.4 }]}><Text style={m.stepBtnTxt}>−</Text></Pressable>
      <Text accessibilityLabel={`${value} Tage`} style={[m.q, { color: C.ink, minWidth: 110, textAlign: 'center' }]}>{value} Tage</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Einen Tag mehr" disabled={value >= 14} onPress={() => onChange(Math.min(14, value + 1))} style={[m.stepBtn, value >= 14 && { opacity: 0.4 }]}><Text style={m.stepBtnTxt}>+</Text></Pressable>
    </View>
  );
}

/** Tägliche Einnahme: ein Tipp «Genommen», der Vorrat zählt mit. Keine Schuld-Texte: offen ist einfach offen. */
function Intake({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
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
function Emergency({ reload, toast }: { reload: () => void; toast: (t: string) => void }) {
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

function greeting() {
  const h = Number(fmtTime(new Date()).slice(0, 2));
  return h >= 5 && h < 11 ? 'Guten Morgen' : h >= 17 && h < 23 ? 'Guten Abend' : 'Hallo';
}

function Flow({ home, initial, startStep, onCancel, onSent, toast }: { home: Home; initial?: Record<string, string>; startStep?: number; onCancel: () => void; onSent: () => void; toast: (t: string) => void }) {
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
        <Pressable accessibilityRole="button" accessibilityLabel={step ? 'Zurück' : 'Abbrechen'} style={{ minHeight: 48, justifyContent: 'center' }} onPress={() => { if (editing.current) { editing.current = false; setStep(Q.length); } else if (step === 0) { void clearDraft(); onCancel(); } else setStep(step - 1); }}><Text style={m.back}>‹ {step ? 'Zurück' : 'Abbrechen'}</Text></Pressable>
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          <Dots total={Q.length + 1} at={step} />
          <Text style={m.stepTxt}>{step < Q.length ? `Frage ${step + 1} von ${Q.length}` : 'Fast fertig'}</Text>
        </View>
      </View>
      {step < Q.length ? (
        <>
          <Text accessibilityRole="header" style={m.q}>{Q[step].t[0]}<Text style={{ fontFamily: F.displayBold, color: C.sun }}>{Q[step].t[1]}</Text>{Q[step].t[2]}</Text>
          <View style={{ gap: 10 }}>
            {Q[step].o.map(([v, sub]) => <Tile key={v} label={v} sub={sub || undefined} selected={draft[Q[step].k] === v} onPress={() => pick(Q[step].k, v)} />)}
          </View>
        </>
      ) : (
        <>
          <Text accessibilityRole="header" style={m.q}>Alles <Text style={{ fontFamily: F.displayBold, color: C.sun }}>richtig?</Text></Text>
          <View style={m.sum}>
            <Row k="Medikament" v={`${home.medication.name}, ${home.medication.dose}`} />
            {Q.map((q, i) => <Row key={q.k} k={q.k} v={draft[q.k]} onEdit={() => { editing.current = true; setStep(i); }} />)}
            <Row k="Apotheke" v={home.pharmacy} last />
          </View>
          <T style={{ color: C.mutedD, fontSize: 14 }}>Antippen, um eine Antwort zu ändern.</T>
          <Cta sun label={busy ? 'Wird gesendet …' : 'Senden'} hint="an deine Ärztin" onPress={send} disabled={busy} />
        </>
      )}
    </View>
  );
}

function Row({ k, v, last, onEdit }: { k: string; v: string; last?: boolean; onEdit?: () => void }) {
  const inner = <><T style={{ color: C.muted, fontSize: 15 }}>{k}</T><T style={{ fontFamily: F.textSemi, fontSize: 15, flexShrink: 1, textAlign: 'right' }}>{v}{onEdit ? '  ›' : ''}</T></>;
  if (onEdit) return <Pressable accessibilityRole="button" accessibilityLabel={`${k}: ${v}. Ändern`} onPress={onEdit} style={[m.row, { minHeight: 48, alignItems: 'center' }, last && { borderBottomWidth: 0 }]}>{inner}</Pressable>;
  return <View style={[m.row, last && { borderBottomWidth: 0 }]}>{inner}</View>;
}

function Done({ title, text, onHome }: { title: React.ReactNode; text: string; onHome: () => void }) {
  return (
    <View style={{ alignItems: 'center', gap: 16, paddingTop: 60 }}>
      <Check />
      <Text accessibilityRole="header" style={[m.q, { textAlign: 'center' }]}>{title}</Text>
      <T style={{ color: C.mutedD, textAlign: 'center', maxWidth: 280 }}>{text}</T>
      <View style={{ alignSelf: 'stretch', marginTop: 10 }}><Cta label="Zur Übersicht" hint="›" onPress={onHome} /></View>
    </View>
  );
}

type Slot = { id: string; at: string; minutes: number; kind: string; mine: boolean };
function Slots({ reload, toast, compact }: { reload: () => void; toast: (t: string) => void; compact?: boolean }) {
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
          <T style={{ fontFamily: F.textMed }}>{fmtSlot(s.at)}</T>
          <T style={{ color: C.forest3, fontFamily: F.textSemi, fontSize: 15 }}>{s.mine ? 'Gebucht' : `Video, ${s.minutes} Min.`}</T>
        </Pressable>
      ))}
    </View>
  );
}

function Termine({ home, reload, toast }: { home: Home | null; reload: () => void; toast: (t: string) => void }) {
  return (
    <View style={{ gap: 14 }}>
      <Text accessibilityRole="header" style={m.title}>Termine</Text>
      {home?.nextAppointment && (
        <Card>
          <Whose you={false} label="Gebucht" />
          <Big>{fmtSlot(home.nextAppointment.at)}</Big>
          <T style={m.hint}>Video-Kontrolle, {home.nextAppointment.minutes} Minuten. Erinnerung am Vortag und 30 Minuten vorher.</T>
        </Card>
      )}
      <Card>
        <T style={m.lbl}>{home?.nextAppointment ? 'Verschieben auf' : 'Freie Video-Kontrollen'}</T>
        <Slots reload={reload} toast={toast} />
      </Card>
    </View>
  );
}

type Msg = { id: string; fromPatient: boolean; body: string; at: string };
function Nachrichten({ reload, toast }: { reload: () => void; toast: (t: string) => void }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [body, setBody] = useState('');
  const load = useCallback(() => { api<Msg[]>('/messages').then((r) => { setMsgs(r); reload(); }).catch(() => {}); }, [reload]);
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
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
function IntakeSettings({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const it = home.intake;
  const save = async (enabled: boolean, time1: string, time2: string | null) => {
    try { await api('/intake-settings', { enabled, time1, time2 }); reload(); } catch (e) { toast((e as ApiError).message); }
  };
  return (
    <Card>
      <T style={m.lbl}>Tägliche Einnahme</T>
      <T style={m.hint}>{it.enabled ? 'Eine kurze Erinnerung, ohne Medikamentenname. In der App ein Tipp «Genommen».' : 'Aus. Auf Wunsch eine kurze Erinnerung pro Einnahme.'}</T>
      {it.enabled && (
        <>
          <T style={{ fontFamily: F.textSemi }}>Erinnern um</T>
          <View style={m.later}>{['07:00', '07:30', '08:00', '09:00'].map((t) => <Chip key={t} label={t} selected={it.time1 === t} onPress={() => save(true, t, it.time2)} />)}</View>
          {it.secondPossible && (
            <>
              <T style={{ fontFamily: F.textSemi }}>Zweite Einnahme</T>
              <View style={m.later}>{[null, '12:00', '13:00', '14:00'].map((t) => <Chip key={t ?? 'aus'} label={t ?? 'Aus'} selected={it.time2 === t} onPress={() => save(true, it.time1, t)} />)}</View>
            </>
          )}
        </>
      )}
      <Cta label={it.enabled ? 'Ausschalten' : 'Einschalten'} onPress={() => save(!it.enabled, it.time1, it.enabled ? it.time2 : null)} />
    </Card>
  );
}

/** Erinnerungen an Alltags-Ankern statt Uhrzeit (G6). Je höchstens 4 Möglichkeiten (G1). */
function AnchorSettings({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const save = async (wake: string, at: string) => {
    try { await api('/anchors', { wake, home: at }); reload(); } catch (e) { toast((e as ApiError).message); }
  };
  return (
    <Card>
      <T style={m.lbl}>Erinnerungen</T>
      <T style={m.hint}>Höchstens eine pro Tag, nie zwischen 21 und 7 Uhr. Sie enden, sobald du bestellt hast.</T>
      <T style={{ fontFamily: F.textSemi }}>Nach dem Aufstehen</T>
      <View style={m.later}>{['07:00', '07:30', '08:00', '09:00'].map((t) => <Chip key={t} label={t} selected={home.anchors.wake === t} onPress={() => save(t, home.anchors.home)} />)}</View>
      <T style={{ fontFamily: F.textSemi }}>Wenn ich zu Hause bin</T>
      <View style={m.later}>{['17:00', '18:00', '18:30', '19:30'].map((t) => <Chip key={t} label={t} selected={home.anchors.home === t} onPress={() => save(home.anchors.wake, t)} />)}</View>
    </Card>
  );
}

function AutopilotSettings({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const save = async (on: boolean, days: number) => {
    try { await api('/settings', { autopilot: on, autopilotDays: days }); toast(on ? `Autopilot an: bei ${days} Tagen liegt alles bereit.` : 'Autopilot aus. Du bestellst selbst.'); reload(); }
    catch (e) { toast((e as ApiError).message); }
  };
  return (
    <Card>
      <T style={m.lbl}>Autopilot</T>
      <T style={m.hint}>{home.autopilot.on ? `An: Wenn noch ${home.autopilot.days} Tage übrig sind, liegt die Bestellung bereit.` : 'Aus: Du bestellst selbst.'}</T>
      {home.autopilot.on && <DayStepper value={home.autopilot.days} onChange={(d) => save(true, d)} />}
      <Cta label={home.autopilot.on ? 'Ausschalten' : 'Einschalten'} onPress={() => save(!home.autopilot.on, home.autopilot.days)} />
    </Card>
  );
}

type Dev = { id: string; name: string; created_at: string; last_seen_at: string | null; current: boolean };
function Profil({ home, reload, onLogout, toast }: { home: Home; reload: () => void; onLogout: () => void; toast: (t: string) => void }) {
  const [devices, setDevices] = useState<Dev[]>([]);
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => { api<Dev[]>('/devices').then(setDevices).catch(() => {}); }, []);
  const saveCount = async () => {
    if (count === null) return;
    try { await api('/supply', { tabletsLeft: count }); toast('Danke, Vorrat aktualisiert.'); setCount(null); reload(); } catch (e) { toast((e as ApiError).message); }
  };
  const logoutAll = async () => { try { await api('/devices/logout-all', {}); } catch { /* sowieso abgemeldet */ } onLogout(); };
  return (
    <View style={{ gap: 14 }}>
      <Text accessibilityRole="header" style={m.title}>Ich</Text>
      <Card>
        <T style={m.lbl}>Mein Medikament</T>
        <Big>{home.medication.name}</Big>
        <T style={m.hint}>{home.medication.dose}{home.medication.pauseWeekdays.length ? ` · Pause: ${home.medication.pauseWeekdays.map((d) => ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d]).join(', ')}` : ''} · Ärztin: {home.doctor} · Apotheke: {home.pharmacy}</T>
      </Card>
      <AutopilotSettings home={home} reload={reload} toast={toast} />
      <AnchorSettings home={home} reload={reload} toast={toast} />
      <IntakeSettings home={home} reload={reload} toast={toast} />
      <Card>
        <T style={m.lbl}>Vorrat stimmt nicht?</T>
        <T style={m.hint}>Zähl kurz nach. Die App rechnet mit {home.medication.tabletsLeft} Tabletten.</T>
        <Stepper value={count ?? home.medication.tabletsLeft} onChange={setCount} />
        {count !== null && <Cta label="Speichern" onPress={saveCount} />}
      </Card>
      <Card>
        <T style={m.lbl}>Angemeldete Geräte</T>
        {devices.map((d) => <Row key={d.id} k={d.name + (d.current ? ' (dieses)' : '')} v={`seit ${fmtDate(d.created_at)}`} />)}
        <Cta label="Alle Geräte abmelden" onPress={logoutAll} />
        <T style={m.hint}>Wenn dein Telefon weg ist: Hier oder in der Praxis abmelden. Für ein neues Telefon gibt dir die Praxis einen neuen Code.</T>
      </Card>
      <Pressable onPress={onLogout} accessibilityRole="button" style={m.linkBtn}><T style={{ color: C.mutedD, textAlign: 'center', textDecorationLine: 'underline' }}>App sperren</T></Pressable>
    </View>
  );
}

const m = StyleSheet.create({
  scroll: { padding: 18, paddingBottom: 30, gap: 14 },
  tabbar: { flexDirection: 'row', backgroundColor: C.forest, borderTopWidth: 1, borderTopColor: C.lineD, paddingTop: 8, paddingBottom: 14 },
  tabBtn: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 4 },
  tabIcon: { fontSize: 20, color: C.mutedD },
  tabText: { fontFamily: F.text, fontSize: 13, color: C.mutedD },
  greet: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  streak: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: C.lineD, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  streakDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.mint },
  cap: { flexDirection: 'row', justifyContent: 'space-between' },
  capText: { color: C.muted, fontSize: 14.5 },
  later: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  hint: { color: C.muted, fontSize: 15 },
  alert: { backgroundColor: C.goldSoft, borderRadius: 12, padding: 12 },
  mini: { borderWidth: 1, borderColor: C.lineD, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  miniSub: { color: C.mutedD, fontSize: 14.5 },
  arrow: { color: '#fff', fontSize: 22 },
  demo: { color: C.sun, fontFamily: F.textSemi, fontSize: 13, textAlign: 'center', marginTop: 6 },
  fhead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  back: { color: '#fff', fontFamily: F.textSemi, fontSize: 16, paddingVertical: 12, paddingRight: 12 },
  stepTxt: { color: C.mutedD, fontFamily: F.text, fontSize: 13 },
  q: { fontFamily: F.display, fontSize: 30, lineHeight: 34, color: '#fff' },
  sum: { backgroundColor: C.paper, borderRadius: 20, padding: 16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  slot: { minHeight: 48, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderWidth: 1, borderColor: C.line, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14, backgroundColor: '#fff' },
  title: { fontFamily: F.display, fontSize: 28, color: '#fff' },
  lbl: { fontFamily: F.textSemi, fontSize: 14, color: C.muted, letterSpacing: 0.3 },
  compose: { gap: 10 },
  composeInput: { borderWidth: 1, borderColor: C.lineD, borderRadius: 18, padding: 14, color: '#fff', fontFamily: F.text, fontSize: 16, minHeight: 80, textAlignVertical: 'top' },
  linkBtn: { alignSelf: 'center', minHeight: 48, justifyContent: 'center', paddingHorizontal: 12 },
  link: { fontFamily: F.textSemi, color: C.forest3, textDecorationLine: 'underline', fontSize: 16 },
  intakeDone: { alignSelf: 'flex-start', borderWidth: 1, borderColor: C.lineD, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, minHeight: 40, justifyContent: 'center' },
  emergency: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: C.sun, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, minHeight: 56 },
  resume: { backgroundColor: C.sun, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, minHeight: 48, justifyContent: 'center' },
  stepBtn: { width: 56, height: 56, borderRadius: 28, borderWidth: 1, borderColor: C.line, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  stepBtnTxt: { fontFamily: F.textSemi, fontSize: 28, color: C.ink, marginTop: -2 },
  msg: { borderWidth: 1, borderColor: C.lineD, borderRadius: 18, padding: 14, gap: 6 },
});
