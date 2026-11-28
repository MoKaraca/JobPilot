FROM mcr.microsoft.com/playwright:v1.65.0-noble

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    fonts-liberation fonts-dejavu-core \
    xvfb x11vnc novnc websockify fluxbox dbus-x11 procps \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3001
ENV DATA_DIR=/data
ENV HEADLESS=true

VOLUME ["/data"]
EXPOSE 3001 3002

CMD ["node", "dist/server.js"]
