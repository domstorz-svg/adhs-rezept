# Tests der nativen App auf Geräten (Maestro)

Die Browser-Tests in `e2e/` prüfen die Web-Vorschau. Keychain/Keystore, Face ID, Push und das Sperren im Hintergrund gibt es nur auf dem Telefon; das prüfen diese Abläufe.

Lokal (Simulator oder per USB verbundenes Telefon, App als Development Build installiert):

```bash
curl -Ls https://get.maestro.mobile.dev | bash
maestro test -e CODE=ABCD-EFGH -e JAHRGANG=1991 app/.maestro/aktivieren-und-bestellen.yaml
maestro test app/.maestro/sperre-im-hintergrund.yaml
```

Automatisch bei jedem Release: EAS Build (Profil `preview`) und danach Maestro auf echten Geräten, z. B. über EAS Workflows oder Maestro Cloud. Dafür braucht es ein Expo-Konto mit EAS-Projekt und Zugang zu Maestro Cloud (siehe README, «Externe Schritte»).

Vor dem Pilot zusätzlich von Hand: VoiceOver (iOS) und TalkBack (Android) durch alle Bildschirme, grösste Systemschrift, Dunkelmodus.
