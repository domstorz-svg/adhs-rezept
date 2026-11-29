import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

// Auf dem Telefon: Keychain (iOS) bzw. Keystore (Android), nur auf diesem Gerät, nicht im Backup.
// In der Web-Vorschau gibt es keinen sicheren Speicher; dort nur für die Demo localStorage.
const opts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export async function getItem(k: string) {
  if (Platform.OS === 'web') { try { return localStorage.getItem(k); } catch { return null; } }
  return SecureStore.getItemAsync(k, opts);
}
export async function setItem(k: string, v: string) {
  if (Platform.OS === 'web') { try { localStorage.setItem(k, v); } catch { /* ignore */ } return; }
  await SecureStore.setItemAsync(k, v, opts);
}
export async function delItem(k: string) {
  if (Platform.OS === 'web') { try { localStorage.removeItem(k); } catch { /* ignore */ } return; }
  await SecureStore.deleteItemAsync(k, opts);
}

// PIN hinter Face ID / Fingerabdruck: nur auf dem Telefon.
export async function setBioPin(pin: string) {
  await SecureStore.setItemAsync('bio_pin', pin, { ...opts, requireAuthentication: true, authenticationPrompt: 'App entsperren' });
}
export async function getBioPin() {
  return SecureStore.getItemAsync('bio_pin', { ...opts, requireAuthentication: true, authenticationPrompt: 'App entsperren' });
}
