FROM mcr.microsoft.com/playwright:v1.51.1-noble

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:99 \
    PORT=8080 \
    PROFILE_BASE_DIR=/data/fb-profiles \
    NOVNC_WEB_DIR=/usr/share/novnc \
    WEBSOCKIFY_HOST=127.0.0.1 \
    WEBSOCKIFY_PORT=6080

RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb \
    fluxbox \
    x11vnc \
    novnc \
    websockify \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev && npx playwright install chromium

COPY tsconfig.json ./
COPY src ./src
RUN npm install -D typescript @types/node @types/express @types/cors && npm run build && npm prune --omit=dev

COPY start-worker.sh /app/start-worker.sh
RUN chmod +x /app/start-worker.sh && mkdir -p /data/fb-profiles

EXPOSE 8080

VOLUME ["/data/fb-profiles"]

CMD ["/app/start-worker.sh"]
