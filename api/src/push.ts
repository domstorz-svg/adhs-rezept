// Push ohne Inhalt. Anbieter per PUSH_PROVIDER: 'log' (Standard, sendet nichts nach aussen) oder 'expo' (Expo Push Service).
// Der Text ist immer neutral: kein Medikament, kein Name, kein Status. Details erst nach Entsperren in der App.
export type PushMessage = { to: string; title?: string; body?: string; badge?: number; sound?: 'default' | null };

export const NEUTRAL = { title: 'Praxis', body: 'Es gibt etwas Neues in der App.' } as const;

export interface PushProvider { name: string; send(messages: PushMessage[]): Promise<void> }

export const sentLog: PushMessage[] = []; // für Tests und den Demo-Betrieb

const logProvider: PushProvider = {
  name: 'log',
  async send(messages) { sentLog.push(...messages); if (sentLog.length > 1000) sentLog.splice(0, sentLog.length - 1000); },
};

const expoProvider: PushProvider = {
  name: 'expo',
  async send(messages) {
    if (!messages.length) return;
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...(process.env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) },
      body: JSON.stringify(messages),
    });
    if (!res.ok) throw new Error(`Expo Push ${res.status}`);
  },
};

export function pushProvider(): PushProvider {
  return process.env.PUSH_PROVIDER === 'expo' ? expoProvider : logProvider;
}

/** Nur Expo-Token annehmen (kein beliebiger Text). */
export const isExpoToken = (t: string) => /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/.test(t);
