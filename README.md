# OpenHoot

Selbstgehostetes Echtzeit-Quiz (ohne festes Spielerlimit). Node.js 18 oder neuer, ein Prozess, keine Datenbank.

## Start mit Docker
    HOST_PASSWORD='ein-langes-passwort' docker compose up -d --build

## Start ohne Docker (Debian/Ubuntu)
Node.js 18+ und npm installieren (`node -v` prüfen), dann:

    sudo useradd -r openhoot
    sudo cp -r . /opt/openhoot
    cd /opt/openhoot && sudo npm ci --omit=dev
    sudo chown -R openhoot /opt/openhoot/data
    echo 'HOST_PASSWORD=ein-langes-passwort' | sudo tee /etc/openhoot.env
    sudo chmod 600 /etc/openhoot.env
    sudo cp deploy/openhoot.service /etc/systemd/system/
    sudo systemctl enable --now openhoot

## MacBook mit Cloudflare Tunnel
Im Terminal `bash ` tippen, `start.command` ins Fenster ziehen, Enter. Kein Docker, kein Homebrew.
Node.js und cloudflared werden in `.tools` geladen (macOS 13.5 oder neuer). Das Passwort steht in `passwort.txt`.
Zum Entfernen den Ordner löschen.

## Spielen
1. Am Beamer `http://SERVER:3000/host` öffnen, anmelden, beim Quiz auf **Spielen**.
2. Spieler öffnen `http://SERVER:3000` (oder scannen den QR-Code), geben PIN und Namen ein.
3. **Start** / **Weiter** per Klick oder Pfeil-rechts.

Ins Internet nur mit HTTPS stellen (`deploy/nginx.conf`), sonst geht das Passwort unverschlüsselt durchs Netz.
Dann `PUBLIC_URL=https://quiz.example.org` setzen, damit der QR-Code stimmt.

## Einstellungen
| Variable | Standard | Bedeutung |
|---|---|---|
| HOST_PASSWORD | zufällig, steht im Log | Moderator-Passwort |
| PORT | 3000 | Port |
| MAX_PLAYERS | keins | optionale Obergrenze pro Spiel |
| PUBLIC_URL | leer | Adresse im QR-Code |
| QUIZ_DIR | data/quizzes | Speicherort der Quizze |

## Punkte
Richtig: 1000 (sofort) bis 500 (letzter Moment), bei doppelten Punkten das Zweifache.
Serienbonus: +100 je weiterer richtiger Antwort in Folge, maximal +500.

## Fragetypen
Quiz, Wahr/Falsch, Antwort eintippen, Umfrage, Puzzle (Reihenfolge), Schieberegler (mit Toleranz; näher dran = mehr Punkte).

## Gestaltung
Auf der Moderatorseite über **🎨 Gestaltung**: Name, Hintergrund (Vorlagen oder eigenes Bild), Farben, Effekte.
Gespeichert in `data/quizzes/gestaltung.cfg`.

## Nicht enthalten
Teammodus, Bild-Upload (nur Bild-URL), Musik, Benutzerkonten.
Laufende Spiele liegen im Arbeitsspeicher und gehen bei einem Neustart verloren.

## Lasttest
    HOST_PASSWORD=... node test/load.js 130
