#!/usr/bin/env bash
set -Eeuo pipefail

export HOME="${HOME:-/home/node}"
export XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-/data/config}"
export XDG_CACHE_HOME="${XDG_CACHE_HOME:-/data/cache}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-app}"
export DISPLAY=":99"

SCREEN_WIDTH="${SCREEN_WIDTH:-1600}"
SCREEN_HEIGHT="${SCREEN_HEIGHT:-1000}"
SCREEN_DEPTH="${SCREEN_DEPTH:-24}"
VNC_PORT="5900"
NOVNC_PORT="8081"

mkdir -p "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_RUNTIME_DIR"
chmod 0700 "$XDG_RUNTIME_DIR" 2>/dev/null || true

XVFB_PID=""
OPENBOX_PID=""
X11VNC_PID=""
WEBSOCKIFY_PID=""
ELECTRON_PID=""

cleanup() {
  trap - EXIT TERM INT

  if [[ -n "$ELECTRON_PID" ]] && kill -0 "$ELECTRON_PID" 2>/dev/null; then
    kill -TERM "$ELECTRON_PID" 2>/dev/null || true
    for _ in $(seq 1 25); do
      kill -0 "$ELECTRON_PID" 2>/dev/null || break
      sleep 0.2
    done
    kill -KILL "$ELECTRON_PID" 2>/dev/null || true
  fi

  for pid in "$WEBSOCKIFY_PID" "$X11VNC_PID" "$OPENBOX_PID" "$XVFB_PID"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill -TERM "$pid" 2>/dev/null || true
    fi
  done
  sleep 0.3
  for pid in "$WEBSOCKIFY_PID" "$X11VNC_PID" "$OPENBOX_PID" "$XVFB_PID"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill -KILL "$pid" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
  rm -f /tmp/x11vnc.pass 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

rm -f /tmp/.X11-unix/X99 /tmp/.X99-lock

echo "[container] 启动虚拟桌面 ${SCREEN_WIDTH}x${SCREEN_HEIGHT}x${SCREEN_DEPTH}..."
Xvfb "$DISPLAY" -screen 0 "${SCREEN_WIDTH}x${SCREEN_HEIGHT}x${SCREEN_DEPTH}" -nolisten tcp -ac +extension RANDR -noreset &
XVFB_PID=$!

for _ in $(seq 1 50); do
  [[ -S /tmp/.X11-unix/X99 ]] && break
  if ! kill -0 "$XVFB_PID" 2>/dev/null; then
    echo "[container] Xvfb 启动失败。" >&2
    exit 1
  fi
  sleep 0.2
done
if [[ ! -S /tmp/.X11-unix/X99 ]]; then
  echo "[container] 等待 X11 显示服务超时。" >&2
  exit 1
fi

openbox --sm-disable >/dev/null 2>&1 &
OPENBOX_PID=$!

X11VNC_ARGS=(-display "$DISPLAY" -forever -shared -localhost -rfbport "$VNC_PORT" -norc -noxdamage)
if [[ -n "${VNC_PASSWORD:-}" ]]; then
  umask 077
  x11vnc -storepasswd "$VNC_PASSWORD" /tmp/x11vnc.pass >/dev/null 2>&1
  umask 022
  X11VNC_ARGS+=(-rfbauth /tmp/x11vnc.pass)
else
  echo "[container] 警告：未设置 VNC_PASSWORD，8081 入口没有密码保护；建议设置密码并限制访问来源。" >&2
  X11VNC_ARGS+=(-nopw)
fi
x11vnc "${X11VNC_ARGS[@]}" &
X11VNC_PID=$!

websockify --web=/usr/share/novnc/ "0.0.0.0:${NOVNC_PORT}" "127.0.0.1:${VNC_PORT}" &
WEBSOCKIFY_PID=$!

ELECTRON_ARGS=(
  --no-sandbox
  --disable-gpu
  --disable-dev-shm-usage
  --password-store=basic
)
if [[ -n "${PROXY_SERVER:-}" ]]; then
  ELECTRON_ARGS+=("--proxy-server=${PROXY_SERVER}")
  echo "[container] Chromium 代理：${PROXY_SERVER}"
fi
if [[ -n "${PROXY_BYPASS_LIST:-}" ]]; then
  ELECTRON_ARGS+=("--proxy-bypass-list=${PROXY_BYPASS_LIST}")
fi

cd /app
/app/node_modules/electron/dist/electron "${ELECTRON_ARGS[@]}" /app &
ELECTRON_PID=$!

echo "[container] 已启动。浏览器访问：http://localhost:${NOVNC_PORT}/vnc.html?autoconnect=true&resize=scale&reconnect=true"

set +e
wait -n "$XVFB_PID" "$OPENBOX_PID" "$X11VNC_PID" "$WEBSOCKIFY_PID" "$ELECTRON_PID"
STATUS=$?
set -e
echo "[container] 关键进程已退出（状态码 ${STATUS}），正在关闭其他服务。" >&2
exit "$STATUS"