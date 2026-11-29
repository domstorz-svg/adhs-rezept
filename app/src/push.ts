// Push ohne Inhalt (Expo Notifications). Nur auf dem Telefon; die Web-Vorschau fragt stattdessen alle 30 s nach.
// Der Push sagt nur «Es gibt etwas Neues in der App.» – Details erst nach dem Entsperren.
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { api } from './api';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: true }),
});

/** Fragt einmal nach Erlaubnis und meldet das Token der Praxis-API. Ohne Erlaubnis läuft alles weiter, nur ohne Push. */
export async function registerPush(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const perm = await Notifications.getPermissionsAsync();
    const granted = perm.granted || (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) return false;
    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
    if (!projectId) return false; // ohne EAS-Projekt (z. B. Expo Go ohne Konfiguration) kein Token
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api('/push-token', { token: data });
    return true;
  } catch {
    return false;
  }
}

/** Bei eingehender Mitteilung die Daten neu laden (statt ständig abzufragen). */
export function onPush(fn: () => void) {
  if (Platform.OS === 'web') return () => {};
  const sub = Notifications.addNotificationReceivedListener(() => fn());
  const sub2 = Notifications.addNotificationResponseReceivedListener(() => fn());
  return () => { sub.remove(); sub2.remove(); };
}

export async function clearBadge() {
  if (Platform.OS !== 'web') await Notifications.setBadgeCountAsync(0).catch(() => {});
}
