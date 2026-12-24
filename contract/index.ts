// Gemeinsamer Vertrag zwischen API, Cockpit und App: die Form der wichtigsten Antworten, einmal beschrieben.
// - API: test/contract.test.ts prüft echte Antworten streng dagegen (fehlende oder zusätzliche Felder fallen auf).
// - Cockpit und App importieren nur die Typen (`import type`), es landet kein Code im Bundle.
// Ändert sich eine Antwort, hier anpassen: Dann zeigt der Typcheck in Cockpit und App jede betroffene Stelle.
import { z } from 'zod';

const iso = z.string(); // Zeitpunkt als ISO-Text (JSON)
const nullable = <T extends z.ZodTypeAny>(t: T) => t.nullable();

// ---------------- Patienten-App ----------------

export const Timeline = z.strictObject({
  stages: z.array(z.strictObject({ key: z.string(), label: z.string(), at: nullable(iso), expected: nullable(iso) })),
  current: z.number(), readyBy: nullable(iso), delayed: z.boolean(),
});

export const PatientHome = z.strictObject({
  firstName: z.string(),
  medication: z.strictObject({ name: z.string(), dose: z.string(), tabletsPerDay: z.number(), tabletsLeft: z.number(), pauseWeekdays: z.array(z.number()) }),
  supplyDays: z.number(), supplyUntil: iso, supplyUncertainDays: z.number(),
  supplyCheck: z.strictObject({ due: z.boolean(), tablets: z.number() }),
  remindAtDays: z.number(), pharmacy: z.string(), doctor: z.string(), streakDays: z.number(),
  care: z.strictObject({ totalDays: z.number(), since: iso, newSection: z.boolean() }),
  refill: nullable(z.strictObject({ left: z.number(), due: z.boolean(), validUntil: iso })),
  emergencyAvailable: z.boolean(),
  intake: z.strictObject({
    enabled: z.boolean(), time1: z.string(), time2: nullable(z.string()), secondPossible: z.boolean(), pauseToday: z.boolean(),
    doses: z.array(z.strictObject({ dose: z.union([z.literal(1), z.literal(2)]), time: nullable(z.string()), state: z.enum(['open', 'taken', 'skipped']) })),
  }),
  controlDueBy: nullable(iso), controlDue: z.boolean(),
  nextAppointment: nullable(z.strictObject({ at: iso, minutes: z.number(), kind: z.string() })),
  order: nullable(z.strictObject({
    id: z.string(), no: z.string(), status: z.string(), months: z.number(), createdAt: iso, updatedAt: iso,
    events: z.array(z.strictObject({ state: z.string(), at: iso })),
    timeline: nullable(Timeline), emergency: z.boolean(), autopilot: z.boolean(),
    prepared: nullable(z.strictObject({ needsCheckin: z.boolean(), checkin: nullable(z.record(z.string(), z.string())) })),
  })),
  autopilot: z.strictObject({ on: z.boolean(), days: z.number(), chosen: z.boolean() }),
  anchors: z.strictObject({ wake: z.string(), home: z.string() }),
  messages: z.number(), unreadMessages: z.number(), reminder: nullable(iso),
});

export const PatientHistory = z.strictObject({
  days: z.array(z.strictObject({ day: z.string(), state: z.enum(['taken', 'skipped', 'pause', 'none']) })),
  orders: z.array(z.strictObject({ id: z.string(), no: z.string(), status: z.string(), months: z.number(), createdAt: iso, pickedUpAt: nullable(iso), checkin: z.record(z.string(), z.string()) })),
});
export const PharmacyChoice = z.strictObject({ id: z.string(), name: z.string(), city: z.string(), current: z.boolean() });

// ---------------- Cockpit ----------------

export const Lane = z.enum(['NOTFALL', 'AUFFAELLIG', 'ROUTINE']);
export const Warning = z.strictObject({
  id: z.string(), version: z.number(), level: z.enum(['STOPP', 'ACHTUNG', 'INFO']), title: z.string(), action: z.string(), detail: z.string().optional(),
});

export const OpenOrder = z.strictObject({
  id: z.string(), no: z.string(), createdAt: iso, months: z.union([z.literal(1), z.literal(3)]), medication: z.string(), dose: z.string(),
  lane: Lane, why: z.array(z.string()), warnings: z.array(Warning), rulesetVersion: z.string(), autopilot: z.boolean(),
  previousCheckin: nullable(z.record(z.string(), z.string())),
  patient: z.strictObject({ id: z.string(), ref: z.string(), name: z.string(), birthYear: z.number(), site: z.string(), pharmacy: z.string(), doctor: z.string() }),
  supplyDays: z.number(), supplyUntil: iso, supplyUncertainDays: z.number(), supplyAtOrder: z.number(),
  lastControlAt: nullable(iso), controlDue: z.boolean(), daysSinceControl: nullable(z.number()),
  lastRxAt: nullable(iso), nextAppointment: nullable(iso),
  checkin: z.record(z.string(), z.string()), checkinFlags: z.array(z.string()), flags: z.array(z.string()), canDecide: z.boolean(),
});

export const ShippingRow = z.strictObject({
  id: z.string(), no: z.string(), status: z.enum(['FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET', 'EINGETROFFEN']),
  patient: z.strictObject({ ref: z.string(), name: z.string() }), medication: z.string(), dose: z.string(), months: z.number(),
  pharmacy: z.string(), pharmacyHin: z.string(), doctor: z.string(), decidedAt: iso, formNo: nullable(z.string()), shippedAt: nullable(iso),
});

export const PrintSheet = z.strictObject({
  no: z.string(), patient: z.string(), ref: z.string(), birthYear: z.number(), medication: z.string(), dose: z.string(), months: z.number(),
  quantity: z.number(), doctor: z.string(), pharmacy: z.string(), decidedAt: iso,
});

export const Gap = z.strictObject({
  patientId: z.string(), ref: z.string(), name: z.string(), site: z.string(), doctor: z.string(), supplyDays: z.number(), until: iso,
  app: z.boolean(), emergency: z.boolean(), openRefills: z.number(), lastCall: nullable(iso), lastOutcome: nullable(z.string()),
});

export const RecallRow = z.strictObject({
  id: z.string(), ref: z.string(), name: z.string(), site: z.string(), doctor: z.string(), lastControlAt: nullable(iso), due: z.boolean(),
  nextAppointment: nullable(iso), canMarkDone: z.boolean(),
});

export const MessageThread = z.strictObject({ patientId: z.string(), ref: z.string(), name: z.string(), lastAt: iso, unread: z.number() });
export const ThreadMessages = z.strictObject({
  name: z.string(), ref: z.string(),
  messages: z.array(z.strictObject({ id: z.string(), fromPatient: z.boolean(), staff: nullable(z.string()), body: z.string(), at: iso })),
});

export const BtmRow = z.strictObject({
  no: z.string(), formNo: z.string(), patient: z.string(), medication: z.string(), months: z.number(), pharmacy: z.string(),
  shippedAt: nullable(iso), status: z.string(), flags: z.array(z.string()),
});

export const PatientRow = z.strictObject({
  id: z.string(), ref: z.string(), name: z.string(), birthYear: z.number(), site: z.string(), pharmacy: z.string(), doctor: z.string(),
  medication: nullable(z.string()), devices: z.number(), activatedAt: nullable(iso), codePending: z.boolean(), leftAt: nullable(iso),
});

export type Timeline = z.infer<typeof Timeline>;
export type PatientHome = z.infer<typeof PatientHome>;
export type PatientHistory = z.infer<typeof PatientHistory>;
export type PharmacyChoice = z.infer<typeof PharmacyChoice>;
export type Lane = z.infer<typeof Lane>;
export type Warning = z.infer<typeof Warning>;
export type OpenOrder = z.infer<typeof OpenOrder>;
export type ShippingRow = z.infer<typeof ShippingRow>;
export type PrintSheet = z.infer<typeof PrintSheet>;
export type Gap = z.infer<typeof Gap>;
export type RecallRow = z.infer<typeof RecallRow>;
export type MessageThread = z.infer<typeof MessageThread>;
export type ThreadMessages = z.infer<typeof ThreadMessages>;
export type BtmRow = z.infer<typeof BtmRow>;
export type PatientRow = z.infer<typeof PatientRow>;
