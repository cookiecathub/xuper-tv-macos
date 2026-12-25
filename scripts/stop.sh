#!/bin/bash
# Detiene el servicio (8910) y el servidor web (8899) de Xuper TV.
set -u

BASE="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$BASE/run"
CACHE="$BASE/cache"
mkdir -p "$RUN"

stop_proc() { # $1=nombre $2=puerto
  local name="$1" port="$2" pid=""
  local pidfile="$RUN/$name.pid"
  if [ -f "$pidfile" ]; then
    pid="$(cat "$pidfile" 2>/dev/null)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null
      for _ in $(seq 1 20); do
        kill -0 "$pid" 2>/dev/null || break
        sleep 0.1
      done
      kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null
    fi
    rm -f "$pidfile"
  fi
  # Limpieza por puerto si quedó un proceso huérfano de este repo
  for p in $(/usr/sbin/lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null); do
    cmd="$(ps -p "$p" -o command= 2>/dev/null || true)"
    case "$cmd" in
      *"$BASE"*|*dev_service.mjs*) kill "$p" 2>/dev/null ;;
    esac
  done
}

stop_proc dev 8910
stop_proc web 8899

# FFmpeg de preparación HLS (huérfano si el servicio murió de golpe)
/usr/bin/pkill -f "$BASE/cache/hls" >/dev/null 2>&1 || true
if [ -d "$CACHE/hls" ]; then
  find "$CACHE/hls" -mindepth 1 -delete >/dev/null 2>&1 || true
fi

if [ "${QUIET:-0}" != "1" ]; then
  echo "Xuper TV detenido."
fi
exit 0
