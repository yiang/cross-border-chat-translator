# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim

ARG ELECTRON_MIRROR=https://github.com/electron/electron/releases/download/

ENV DEBIAN_FRONTEND=noninteractive \
    ELECTRON_MIRROR=${ELECTRON_MIRROR} \
    HOME=/home/node \
    XDG_CONFIG_HOME=/data/config \
    XDG_CACHE_HOME=/data/cache \
    XDG_RUNTIME_DIR=/tmp/runtime-app \
    DISPLAY=:99

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      bash \
      ca-certificates \
      curl \
      dbus-x11 \
      fonts-dejavu-core \
      fonts-noto-cjk \
      libasound2 \
      libatk-bridge2.0-0 \
      libatk1.0-0 \
      libcairo-gobject2 \
      libcairo2 \
      libcups2 \
      libdbus-1-3 \
      libdrm2 \
      libexpat1 \
      libfontconfig1 \
      libgbm1 \
      libgtk-3-0 \
      libnotify4 \
      libnspr4 \
      libnss3 \
      libpango-1.0-0 \
      libpangocairo-1.0-0 \
      libsecret-1-0 \
      libx11-6 \
      libx11-xcb1 \
      libxcb-dri3-0 \
      libxcomposite1 \
      libxdamage1 \
      libxfixes3 \
      libxkbcommon0 \
      libxrandr2 \
      libxshmfence1 \
      libxss1 \
      libxtst6 \
      novnc \
      openbox \
      tini \
      websockify \
      x11vnc \
      xdg-utils \
      xvfb \
 && rm -rf /var/lib/apt/lists/*

# Reuse the node user (UID/GID 1000) already provided by the base image.
RUN install -d -o node -g node /app /data /data/config /data/cache /tmp/runtime-app \
 && chmod 0700 /tmp/runtime-app

WORKDIR /app
USER node:node

COPY --chown=node:node package*.json ./
# electron 45.x ships install.js but dropped the npm "postinstall" hook, so a
# plain `npm install` fetches only the JS wrapper and NOT the ~100MB binary.
# Invoke install.js explicitly (honouring ELECTRON_MIRROR) and fail loudly if
# the binary is still missing, so we never bake a broken image again.
RUN npm install --no-audit --no-fund \
 && node node_modules/electron/install.js \
 && npm cache clean --force \
 && test -x /app/node_modules/electron/dist/electron \
 && echo "[dockerfile] Electron binary present: $(cat /app/node_modules/electron/path.txt 2>/dev/null || echo electron)"

COPY --chown=node:node desktop ./desktop
COPY --chown=node:node shared ./shared
COPY --chown=node:node docker ./docker
RUN chmod 0755 /app/docker/entrypoint.sh

EXPOSE 8081
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl --fail --silent --show-error http://127.0.0.1:8081/vnc.html > /dev/null || exit 1

ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker/entrypoint.sh"]