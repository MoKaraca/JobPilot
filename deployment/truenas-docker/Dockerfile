FROM mcr.microsoft.com/playwright:v1.65.0-noble

WORKDIR /app

# Install fonts for Turkish & European UTF-8 rendering in PDFs and browser forms
RUN apt-get update && apt-get install -y --no-install-recommends \
    fonts-liberation fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data
ENV HEADLESS=true

VOLUME ["/data"]
EXPOSE 3000

CMD ["node", "dist/server.js"]
