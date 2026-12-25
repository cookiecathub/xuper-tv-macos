#!/bin/bash
# Arranca Xuper TV (servicio 8910 + web 8899) desde este repo y abre Safari.
set -u

BASE="$(cd "$(dirname "$0")/.." && pwd)"
APP="$BASE/app"
RUN="$BASE/run"
LOG="$BASE/logs"
URL="http://127.0.0.1:8899/index.html?service=http://127.0.0.1:8910"
NODE="$(command -v node || echo /opt/homebrew/bin/node)"
PY="$(command -v python3 || echo /usr/bin/python3)"

mkdir -p "$RUN" "$LOG"

alive() { [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null; }

start_proc() { # $1=nombre $2=puerto $3..=comando
  local name="$1" port="$2"; shift 2
  local pidfile="$RUN/$name.pid" pid=""
  [ -f "$pidfile" ] && pid="$(cat "$pidfile" 2>/dev/null)"
  if alive "$pid"; then
    return 0
  fi
  nohup "$@" >>"$LOG/$name.log" 2>&1 &
  echo $! > "$pidfile"
}

start_proc dev 8910 "$NODE" "$APP/tools/dev_service.mjs" 8910
start_proc web 8899 "$PY" -m http.server 8899 --bind 127.0.0.1 --directory "$APP/webos/fidelity"

# Espera a que ambos respondan (máx. ~10 s)
ok=0
for _ in $(seq 1 40); do
  if curl -sf -m 1 "http://127.0.0.1:8910/ping" >/dev/null 2>&1 \
     && curl -sf -m 1 "http://127.0.0.1:8899/index.html" >/dev/null 2>&1; then
    ok=1; break
  fi
  sleep 0.25
done

if [ "$ok" -ne 1 ]; then
  echo "Xuper TV no arrancó correctamente. Revisa $LOG/dev.log y $LOG/web.log" >&2
  exit 1
fi

if [ "${NO_OPEN:-0}" != "1" ]; then
  # Safari reproduce HEVC/HLS mejor que Chrome en macOS
  open -a Safari "$URL" 2>/dev/null || open "$URL"
fi

echo "Xuper TV listo: $URL"
