# OpenHoot

Selbstgehostetes Echtzeit-Quiz (ohne festes Spielerlimit). Node.js 18 oder neuer, ein Prozess, keine Datenbank.

## Funktionen

- Der Beitrittslink und QR-Code verwenden die Adresse, unter der der Moderator OpenHoot geöffnet hat. Den QR-Code kann man zum Vergrößern anklicken.
- Während des Spiels kann der Moderator Spieler umbenennen, entfernen oder für die laufende Partie sperren.
- Da Spieler kein Konto benötigen, bindet die Sperre den Namen und die Browserkennung des Spielers. Sie ist keine konto- oder geräteübergreifende Identitätsprüfung.

## macos start
```
bash start.command
```

`start.command` startet einen temporären Cloudflare Quick Tunnel und zeigt dessen aktuelle Adresse an. Die Adresse funktioniert nur, solange das Startskript und der Tunnel laufen; nach einem Neustart kann Cloudflare eine andere Adresse vergeben. Für eine dauerhaft feste Adresse ist ein benannter Cloudflare Tunnel mit eigener Domain erforderlich.
