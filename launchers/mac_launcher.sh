#!/bin/bash
# Courtside Stat Desk for Mac: starts Courtside Stat Desk in the background (no Terminal window) and opens it in its own window.
# Your game, UNO settings, logos and headshots are kept in Desktop/Courtside Stat Desk.
BUNDLED="$(cd "$(dirname "$0")/../Resources/app" && pwd)"
USERAPP="$HOME/Library/Application Support/Courtside Stat Desk/app"   # updates download here
DATA="$HOME/Desktop/Courtside Stat Desk"
OLD_DATA="$HOME/Documents/Courtside Stat Desk"   # where versions before 1.17 kept it
LOG="$HOME/Library/Logs/CourtsideStatDesk.log"
# One time: move the folder from Documents to the Desktop (only when Courtside isn't running and the Desktop has none yet)
if [ -d "$OLD_DATA" ] && [ ! -e "$DATA" ] && ! /usr/bin/curl -s -m 1 -o /dev/null "http://localhost:8788/api/state" 2>/dev/null; then
  mkdir -p "$HOME/Desktop" && mv "$OLD_DATA" "$DATA" 2>/dev/null
fi
PORT="$(grep -o '"port"[^0-9]*[0-9]*' "$DATA/settings.json" 2>/dev/null | grep -o '[0-9]*$')"
PORT="${PORT:-8788}"
URL="http://localhost:$PORT/"

# Node.js: look where its installers put it (apps opened from Finder don't get the Terminal's PATH)
NODE=""
for c in /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.volta/bin/node"; do
  if [ -x "$c" ]; then NODE="$c"; break; fi
done
if [ -z "$NODE" ]; then for c in "$HOME"/.nvm/versions/node/*/bin/node; do [ -x "$c" ] && NODE="$c"; done; fi
if [ -z "$NODE" ]; then NODE="$(/bin/zsh -lc 'command -v node' 2>/dev/null)"; fi
if [ -z "$NODE" ] || [ ! -x "$NODE" ]; then
  ANSWER=$(/usr/bin/osascript -e 'display dialog "Courtside Stat Desk needs Node.js (free) to run.

Download the LTS version from nodejs.org, install it, then open Courtside Stat Desk again." buttons {"Cancel", "Get Node.js"} default button 2 with title "Courtside Stat Desk" with icon caution' 2>/dev/null)
  case "$ANSWER" in *Get*) /usr/bin/open "https://nodejs.org/en/download" ;; esac
  exit 0
fi

running() { /usr/bin/curl -s -m 1 -o /dev/null -w '%{http_code}' "http://localhost:$PORT/api/state" 2>/dev/null | grep -q 200; }

if ! running; then
  mkdir -p "$DATA" "$(dirname "$LOG")"
  echo "---- $(date) starting Courtside Stat Desk with $NODE" >> "$LOG"
  # check GitHub for a newer Courtside Stat Desk (a few seconds at most; skipped when offline)
  APP_DIR="$("$NODE" "$BUNDLED/update.js" "$BUNDLED" "$USERAPP" 2>>"$LOG" | tail -n 1)"
  [ -f "$APP_DIR/server.js" ] || APP_DIR="$BUNDLED"
  cd "$APP_DIR" || exit 1
  COURTSIDE_DATA="$DATA" PORT="$PORT" nohup "$NODE" server.js >> "$LOG" 2>&1 < /dev/null &
  disown
  for i in $(seq 1 60); do running && break; sleep 0.25; done
  if ! running; then
    /usr/bin/osascript -e 'display dialog "Courtside Stat Desk could not start. The details are in your Library › Logs › CourtsideStatDesk.log file (it usually means Node.js needs updating, or another program is already using port '"$PORT"')." buttons {"OK"} default button 1 with title "Courtside Stat Desk" with icon stop' >/dev/null 2>&1
    exit 1
  fi
fi

# Its own window: Chrome, Edge or Brave in app mode; otherwise the default browser (Safari: File › Add to Dock)
for B in "/Applications/Google Chrome.app" "/Applications/Microsoft Edge.app" "/Applications/Brave Browser.app" "$HOME/Applications/Google Chrome.app"; do
  if [ -d "$B" ]; then /usr/bin/open -na "$B" --args --app="$URL" --window-size=1440,900; exit 0; fi
done
/usr/bin/open "$URL"
