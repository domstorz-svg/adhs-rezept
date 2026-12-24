// Heute: Vorrat, Autopilot, Einnahme, Notfall.
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { loadDraft, queue, type Draft } from '../outbox';
import { api, ApiError, DEMO, fmtDate, fmtShort, fmtSlot, fmtTime, fmtWhen, type Home } from '../api';
import { AREAS, F, type Area } from '../theme';
import { Icon } from '../Icon';
import { Big, Card, Chip, Cta, Link, Pills, Sign, T, Tile, Track, Whose, Wide } from '../ui';
import { Q, scrollTop, type Snooze, type SubPage, type Tab } from './shared';
import { Slots } from './Termine';
import { m } from './styles';

const CLOSED = ['ABGEGEBEN', 'ABGELEHNT', 'ZURUECKGEZOGEN', 'VERFALLEN'];

export function HomeTab({ home, reload, go, sub, onStart, onPicked, onSent, toast }: { home: Home; reload: () => void; go: (t: Tab) => void; sub: (p: SubPage) => void; onSent: () => void; onStart: (initial?: Record<string, string>, step?: number) => void; onPicked: () => void; toast: (t: string) => void }) {
  const o = home.order;
  const idle = !o || CLOSED.includes(o.status);
  const low = home.supplyDays <= home.remindAtDays;
  const empty = home.supplyDays <= 3;
  const [resume, setResume] = useState<Draft | null>(null);
  useEffect(() => { loadDraft().then(setResume).catch(() => {}); }, [home.order?.status]);
  const [busy, setBusy] = useState(false);
  /** Eine Aktion aufs Mal; Fehler als ruhiger Hinweis. */
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } catch (e) { toast((e as ApiError).message); reload(); } finally { setBusy(false); }
  };
  const sendPrepared = () => run(async () => { await api('/orders/current/send', {}); onSent(); });
  const pickup = (months: 1 | 3) => run(async () => { await api('/orders/current/pickup', { months }); onPicked(); });
  const refill = () => run(async () => { await api('/refill', {}); onPicked(); });
  const withdraw = () => run(async () => { await api('/orders/current/withdraw', {}); toast('Zurückgezogen. Du kannst jederzeit neu bestellen.'); reload(); });

  let card;
  if (o?.status === 'VORBEREITET' && o.prepared && !o.prepared.needsCheckin) {
    // Autopilot: fertig vorbereitet, ein Tipp genügt (G7 Vorbelegung, G2 nichts merken).
    const prev = o.prepared.checkin ?? {};
    card = (
      <Card a="see">
        <Whose you icon="rezept" label="Du bist dran · 1 Tipp" />
        <Big>Neues Rezept vorbereitet</Big>
        <T style={m.hint}>{home.medication.name} wie bisher, {home.pharmacy}.</T>
        <Cta a="see" label={busy ? 'Wird gesendet …' : 'Passt, senden'} hint="an deine Ärztin" onPress={sendPrepared} disabled={busy} />
        <Pills days={home.supplyDays} low={empty} />
        <T style={m.hint}>Noch {tage(home.supplyDays)} Vorrat, bis {fmtShort(home.supplyUntil)}</T>
        <Later home={home} reload={reload} toast={toast}>
          <Link a="see" label="Etwas ändern" onPress={() => onStart({ ...prev, Menge: o.months === 3 ? '3 Monate' : '1 Monat' })} />
        </Later>
      </Card>
    );
  } else if (idle && home.refill?.due) {
    // Teilbezug: Das 3-Monats-Rezept liegt noch in der Apotheke. Abholen statt bestellen.
    card = (
      <Card a={empty ? 'rost' : 'gold'}>
        <Whose you icon="apotheke" a={empty ? 'rost' : 'gold'} label="Du bist dran · nur abholen" />
        <Big>Hol den nächsten Monat ab.</Big>
        <T style={m.hint}>Dein Rezept liegt noch in der {home.pharmacy}. Neu bestellen musst du nicht.</T>
        <Cta a="gold" icon="check" label={busy ? 'Einen Moment …' : 'Abgeholt'} hint="1 Monat dazu" onPress={refill} disabled={busy} />
        <Pills days={home.supplyDays} low={empty} />
        <T style={m.hint}>Noch {tage(home.supplyDays)} Vorrat, bis {fmtShort(home.supplyUntil)}</T>
        <Later home={home} reload={reload} toast={toast} a="gold">
          <Link a="gold" label="Geht nicht? Neu bestellen" onPress={() => onStart()} />
        </Later>
      </Card>
    );
  } else if (idle || o.status === 'VORBEREITET') {
    card = (
      <Card a={empty ? 'rost' : 'gold'}>
        <Whose you={low} icon={low ? 'pille' : 'check'} a={empty ? 'rost' : low ? 'see' : 'salbei'} label={empty ? 'Vorrat fast leer · Du bist dran' : low ? 'Du bist dran' : 'Alles im Lot'} />
        {/* G3: Datum mit Wochentag; «etwa», wenn länger nicht gezählt (ehrliche Unsicherheit). */}
        <Big>Dein Vorrat reicht bis {home.supplyUncertainDays > 0 ? 'etwa ' : ''}{fmtShort(home.supplyUntil)}</Big>
        {empty && <T style={m.sub}>Kein Problem. Wir machen es jetzt schnell.</T>}
        {(low || o?.status === 'VORBEREITET') && <Cta a="see" label="Nachbestellen" hint={`${Q.length} kurze Fragen`} onPress={() => onStart()} />}
        <Pills days={home.supplyDays} low={empty} />
        <View style={m.cap}><T style={m.capText}>{tage(home.supplyDays)} · {home.medication.tabletsLeft} Tabletten</T><T style={m.capText}>{home.medication.name.split(' ')[0]}</T></View>
        {low && <Later home={home} reload={reload} toast={toast} />}
        {!low && <T style={m.hint}>{home.refill ? `Von deinem Rezept ${home.refill.left === 1 ? 'ist noch 1 Monat' : `sind noch ${home.refill.left} Monate`} offen. Wir erinnern dich ans Abholen.` : `Wir erinnern dich, wenn noch ${home.remindAtDays} Tage übrig sind.`}</T>}
        {o?.status === 'ABGELEHNT' && <Pressable accessibilityRole="button" onPress={() => go('nachrichten')} style={m.alert}><T style={m.alertText}>Die Praxis möchte kurz mit dir sprechen und ruft heute an. Ihre Nachricht liegt unter «Nachrichten».</T></Pressable>}
      </Card>
    );
  } else if (o.status === 'KONTROLLE') {
    card = (
      <Card a="pflaume">
        <Whose you icon="termine" a="pflaume" />
        <Big>Kurz sehen, dann gibt es das Rezept.</Big>
        <T style={m.hint}>Wähle einen Termin. Ein Tipp genügt.</T>
        <Slots reload={reload} toast={toast} compact />
        <Withdraw onYes={withdraw} />
      </Card>
    );
  } else if (o.status === 'EINGETROFFEN') {
    card = (
      <Card a="salbei">
        <Whose you icon="apotheke" a="salbei" label="Bereit · Du bist dran" />
        <Big>Liegt bereit in der {home.pharmacy}.</Big>
        <Pickup months={o.months} busy={busy} onPick={pickup} />
        <Track status={o.status} timeline={o.timeline} />
      </Card>
    );
  } else {
    const txt: Record<string, string> = { GESENDET: 'Deine Ärztin prüft die Bestellung.', FREIGEGEBEN: 'Freigegeben. Das Rezept wird gedruckt.', GEDRUCKT: 'Freigegeben. Das Rezept wird unterschrieben.', UNTERSCHRIEBEN: 'Unterschrieben. Das Rezept geht heute an die Apotheke.', VERSENDET: 'Das Rezept ist unterwegs zu deiner Apotheke.' };
    card = (
      <Card a="pflaume">
        <Whose you={false} icon={o.status === 'VERSENDET' ? 'unterwegs' : 'praxis'} />
        <Big>{txt[o.status]}</Big>
        <Track status={o.status} timeline={o.timeline} />
        {o.timeline?.delayed
          ? <T style={m.hint}>Dauert gerade länger als üblich. Du musst nichts tun, die Praxis ist dran.</T>
          : o.timeline?.readyBy ? <T style={m.sub}>Bereit meist bis {fmtWhen(o.timeline.readyBy)}.</T> : null}
        {o.emergency && <View style={m.alert}><T style={m.alertText}>Die Praxis weiss Bescheid und ruft dich heute zurück. Sie sagt dir, wie du heute zu deinem Medikament kommst.</T></View>}
        <T style={m.hint}>Du musst nichts tun. Du bekommst eine Mitteilung, sobald es bereitliegt.</T>
        {o.status === 'GESENDET' && <Withdraw onYes={withdraw} />}
      </Card>
    );
  }

  const showEmergency = home.emergencyAvailable && !o?.emergency && (idle || ['VORBEREITET', 'GESENDET', 'KONTROLLE'].includes(o.status));
  return (
    <View style={{ gap: 12 }}>
      <View style={m.greet}>
        <T style={m.greetText}>{greeting()}, {home.firstName}</T>
        {/* G10: «Tage gut versorgt» fällt nie auf 0. Nach einer Lücke: neuer Abschnitt, die Summe bleibt. */}
        {home.care.totalDays > 0 && (
          <View style={m.streak}><View style={m.streakDot} />
            <T style={{ color: AREAS.salbei.bft, fontSize: 16, ...F.textMed }}>{home.care.newSection ? `Neuer Abschnitt seit ${fmtShort(home.care.since)} · insgesamt ` : ''}{tage(home.care.totalDays)} gut versorgt</T>
          </View>
        )}
      </View>
      {resume && (idle || o.status === 'VORBEREITET') && <Wide a="see" icon="rezept" label="Weitermachen, wo du warst" sub={`Frage ${Math.min(resume.step + 1, Q.length)} von ${Q.length}`} onPress={() => onStart(resume.draft, resume.step)} />}
      {home.intake.enabled && home.intake.doses.length > 0 && <Intake home={home} reload={reload} toast={toast} />}
      {card}
      {showEmergency && <Emergency reload={reload} toast={toast} />}
      {home.supplyCheck.due && idle && <SupplyCheck home={home} reload={reload} toast={toast} />}
      <Wide a="pflaume" icon="termine" label="Nächste Kontrolle" sub={home.nextAppointment ? `Gebucht: ${fmtSlot(home.nextAppointment.at)}` : home.controlDueBy ? `${home.controlDue ? 'Fällig seit' : 'Fällig bis'} ${fmtDate(home.controlDueBy)}` : 'Termin buchen'} onPress={() => go('termine')} />
      {home.unreadMessages > 0 && <Wide icon="nachrichten" label="Nachrichten" sub={`${home.unreadMessages} neu von der Praxis`} onPress={() => go('nachrichten')} />}
      <Wide a="salbei" icon="verlauf" label="Dein Verlauf" sub="Einnahme und Bestellungen" onPress={() => sub('verlauf')} />
      <Text style={m.demo}>Demo · erfundene Beispieldaten</Text>
      {DEMO && <Link label="Demo: 7 Tage vorspulen" onPress={() => { void api('/demo/skip', { days: 7 }).then(() => { toast('7 Tage später …'); reload(); scrollTop(); }); }} />}
    </View>
  );
}

const tage = (n: number) => `${n} ${n === 1 ? 'Tag' : 'Tage'}`;

/** «Später» erst auf Wunsch aufklappen (G1 wenig aufs Mal) und nur mit konkretem Anker (G6). */
function Later({ home, reload, toast, a = 'see', children }: { home: Home; reload: () => void; toast: (t: string) => void; a?: Area; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const later = async (preset: Snooze) => {
    try { const r = await api<{ remindAt: string }>('/reminders', { preset }); toast(`Okay. Wir erinnern dich ${fmtShort(r.remindAt)} um ${fmtTime(r.remindAt)}.`); setOpen(false); reload(); }
    catch (e) { toast((e as ApiError).message); }
  };
  return (
    <>
      <View style={m.pair}>
        {children}
        <Link a={a} label={open ? 'Doch jetzt' : 'Später'} onPress={() => setOpen(!open)} />
      </View>
      {open && (
        <View style={m.later}>
          <Chip a={a} label="Heute 18:00" onPress={() => later('today18')} />
          <Chip a={a} label="Morgen nach dem Aufstehen" onPress={() => later('tomorrow_wake')} />
          <Chip a={a} label="Wenn ich zu Hause bin" onPress={() => later('at_home')} />
        </View>
      )}
      {!open && home.reminder && <T style={m.hint}>Erinnerung {fmtShort(home.reminder)} um {fmtTime(home.reminder)}</T>}
    </>
  );
}

/** Zurückziehen mit einer Rückfrage an Ort und Stelle, ohne Dialogfenster. */
function Withdraw({ onYes }: { onYes: () => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <Link a="pflaume" label="Bestellung zurückziehen" onPress={() => setAsk(true)} />;
  return (
    <View style={{ gap: 4 }}>
      <T style={m.sub}>Wirklich zurückziehen?</T>
      <View style={m.pair}>
        <Link a="pflaume" label="Ja, zurückziehen" onPress={onYes} />
        <Link a="pflaume" label="Nein, lassen" onPress={() => setAsk(false)} />
      </View>
    </View>
  );
}

/** Abholen. Bei 3 Monaten zählt, was die Apotheke wirklich mitgegeben hat, sonst wäre der Vorrat falsch. */
function Pickup({ months, busy, onPick }: { months: number; busy: boolean; onPick: (m: 1 | 3) => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <Cta a="salbei" icon="check" label="Abgeholt" hint="Vorrat auffüllen" disabled={busy} onPress={() => (months === 3 ? setAsk(true) : onPick(1))} />;
  return (
    <View style={{ gap: 8 }}>
      <T style={m.sub}>Wie viel hast du bekommen?</T>
      <Tile a="salbei" label="1 Monat" sub="Den Rest holst du später ab" onPress={() => onPick(1)} />
      <Tile a="salbei" label="Alle 3 Monate" onPress={() => onPick(3)} />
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
    <Card a="gold">
      <T style={m.lbl}>Kurz nachzählen</T>
      <Text accessibilityRole="header" style={[m.q, { fontSize: 24, lineHeight: 30 }]}>Stimmt es noch? {count === null ? `${home.supplyCheck.tablets} Tabletten` : ''}</Text>
      {count === null ? (
        <View style={{ flexDirection: 'row', gap: 18, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Cta a="gold" label="Ja, stimmt" onPress={confirm} />
          <Cta quiet a="gold" label="Korrigieren" onPress={() => setCount(home.supplyCheck.tablets)} />
        </View>
      ) : (
        <>
          <Stepper value={shown} onChange={setCount} />
          <Cta a="gold" label="Speichern" hint={`${shown} Tabletten`} onPress={save} />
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
      <Text accessibilityLabel={`${value} Tabletten`} style={[m.q, { minWidth: 72 }]}>{value}</Text>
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
      <Sign icon="autopilot" a="see" />
      <Text accessibilityRole="header" style={m.q}>Soll die App dein Rezept <Text style={m.qAccent}>vorbereiten?</Text></Text>
      <T style={m.hint}>Wenn noch {days} Tage übrig sind, liegt die Bestellung fertig bereit. Du bestätigst mit einem Tipp. Deine Ärztin entscheidet wie immer selbst.</T>
      <Card a="see">
        <T style={m.lbl}>Vorbereiten, wenn noch so viele Tage übrig sind</T>
        <DayStepper value={days} onChange={setDays} />
      </Card>
      <Cta a="see" label="Ja, so machen" hint="empfohlen" onPress={() => choose(true)} />
      <Link a="see" label="Lieber selbst bestellen" onPress={() => choose(false)} />
      <T style={m.hint}>Jederzeit änderbar unter «Ich».</T>
    </View>
  );
}

/** Schwelle 7–14 Tage mit grossen Plus/Minus-Knöpfen. */
export function DayStepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'center' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Einen Tag weniger" disabled={value <= 7} onPress={() => onChange(Math.max(7, value - 1))} style={[m.stepBtn, value <= 7 && { opacity: 0.4 }]}><Text style={m.stepBtnTxt}>−</Text></Pressable>
      <Text accessibilityLabel={`${value} Tage`} style={[m.q, { minWidth: 110 }]}>{value} Tage</Text>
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
      // «Genommen» quittiert die Zeile selbst («Heute notiert»); ein Hinweis unten würde nur den nächsten Knopf verdecken.
      if (!taken) toast('Okay, notiert. Die Tablette bleibt im Vorrat.');
      reload();
    } catch (e) { toast((e as ApiError).message); } finally { setBusy(false); }
  };
  if (!open) {
    return (
      <View accessibilityLiveRegion="polite" style={[m.intakeDone, { flexDirection: 'row', alignItems: 'center', gap: 6 }]}>
        <Icon name="check" color={AREAS.salbei.bf} size={18} width={2.4} />
        <T style={{ color: AREAS.salbei.bft, ...F.textMed }}>Heute notiert</T>
      </View>
    );
  }
  // Eine Zeile statt einer Karte: Die Hauptsache des Tages bleibt ohne Scrollen sichtbar.
  const label = home.intake.doses.length > 1 ? (open.dose === 1 ? 'Erste' : 'Zweite') : 'Heute';
  return (
    <View style={m.intake}>
      <View>
        <Text style={m.intakeTime}>{label}</Text>
        {open.time && <Text style={m.capText}>{open.time}</Text>}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Genommen, Vorrat zählt mit" disabled={busy} onPress={() => note(true)} style={m.intakeYes}>
          <View style={m.intakeDot}><Icon name="check" color="#fff" size={20} width={2.4} /></View>
          <Text style={{ ...F.textSemi, fontSize: 17, color: AREAS.salbei.bft }}>Genommen</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Heute ausgelassen" disabled={busy} onPress={() => note(false)} style={m.intakeNo}>
          <Text style={{ ...F.text, fontSize: 16, color: AREAS.salbei.bft }}>Ausgelassen</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Notfall-Knopf: ruhig, ohne Scham (Kern 7); Rost nur hier und bei fast leerem Vorrat. Erscheint erst unter 4 Tagen Vorrat. */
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
  return <Wide a="rost" icon="dringend" label={busy ? 'Wird gesendet …' : 'Ich habe fast nichts mehr'} sub="Ich brauche es schnell. Die Praxis ruft dich heute zurück." hint="Die Praxis ruft dich heute zurück" onPress={press} />;
}

export function greeting() {
  const h = Number(fmtTime(new Date()).slice(0, 2));
  return h >= 5 && h < 11 ? 'Guten Morgen' : h >= 17 && h < 23 ? 'Guten Abend' : 'Hallo';
}
