#!/bin/bash
# Startet OpenHoot samt Cloudflare-Tunnel. Alle Programme landen im Unterordner .tools
set -euo pipefail
cd "$(dirname "$0")"
TOOLS="$PWD/.tools"
mkdir -p "$TOOLS"
case "$(uname -m)" in
  arm64) NODE_ARCH=arm64; CF_ARCH=arm64 ;;
  x86_64) NODE_ARCH=x64; CF_ARCH=amd64 ;;
  *) echo "Nicht unterstützter Prozessor: $(uname -m)"; exit 1 ;;
esac

if [ ! -x "$TOOLS/node/bin/node" ]; then
  echo "Lade Node.js (nur beim ersten Start) …"
  BASE=https://nodejs.org/dist/latest-v24.x
  LINE=$(curl -fsSL "$BASE/SHASUMS256.txt" | grep "darwin-$NODE_ARCH.tar.gz$")
  FILE=${LINE##* }
  curl -fL --progress-bar "$BASE/$FILE" -o "$TOOLS/$FILE"
  (cd "$TOOLS" && echo "$LINE" | shasum -a 256 -c -)
  rm -rf "$TOOLS/node" && mkdir "$TOOLS/node"
  tar -xzf "$TOOLS/$FILE" -C "$TOOLS/node" --strip-components 1
  rm "$TOOLS/$FILE"
fi
if [ ! -x "$TOOLS/cloudflared" ]; then
  echo "Lade cloudflared (nur beim ersten Start) …"
  curl -fL --progress-bar "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-$CF_ARCH.tgz" -o "$TOOLS/cf.tgz"
  tar -xzf "$TOOLS/cf.tgz" -C "$TOOLS"
  rm "$TOOLS/cf.tgz"
fi

if [ ! -s passwort.txt ]; then
  (umask 077; openssl rand -hex 8 > passwort.txt)
fi

echo "Starte Tunnel …"
LOG="$TOOLS/tunnel.log"
: > "$LOG"
"$TOOLS/cloudflared" tunnel --no-autoupdate --url http://127.0.0.1:3000 > "$LOG" 2>&1 &
CF=$!
trap 'kill $CF 2>/dev/null || true' EXIT
URL=""
for _ in $(seq 1 60); do
  URL=$(grep -Eo 'https://[a-z0-9]+(-[a-z0-9]+)+\.trycloudflare\.com' "$LOG" | head -n 1 || true)
  [ -n "$URL" ] && break
  kill -0 $CF 2>/dev/null || break
  sleep 1
done
if [ -z "$URL" ]; then echo "Der Tunnel ist nicht gestartet:"; tail -n 20 "$LOG"; exit 1; fi

echo
echo "  Spieler:    $URL"
echo "  Moderator:  http://localhost:3000/host"
echo "  Passwort:   $(cat passwort.txt)"
echo "  Beenden:    Ctrl+C"
echo
(sleep 2; open "http://localhost:3000/host") &
HOST_PASSWORD="$(cat passwort.txt)" PUBLIC_URL="$URL" caffeinate -i "$TOOLS/node/bin/node" server.js
