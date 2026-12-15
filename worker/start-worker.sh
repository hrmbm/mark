#!/usr/bin/env bash
set -euo pipefail

export DISPLAY=${DISPLAY:-:99}

# Clean stale lock if container restarted unexpectedly
rm -f /tmp/.X99-lock

Xvfb "$DISPLAY" -screen 0 1366x860x24 -ac +extension GLX +render -noreset &
sleep 1

fluxbox &
x11vnc -display "$DISPLAY" -forever -shared -nopw -rfbport 5900 -quiet &
websockify --web=/usr/share/novnc/ 127.0.0.1:6080 127.0.0.1:5900 &

echo "[Omni Cloud Worker] Xvfb + x11vnc + websockify active on port 8080"
exec node /app/dist/index.js
