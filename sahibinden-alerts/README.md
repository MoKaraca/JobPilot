# Sahibinden Live Alerts (Standalone TrueNAS SCALE App)

Completely independent, self-hosted **Sahibinden Favori Aramalar Live Alert System** with instant **Telegram** notifications, price-drop tracking, deal alerts, and a Chrome Userscript bridge.

> **Independent from `Personal-bot`:** Uses its own container (`sahibinden-live-alerts`), its own port (`3001` vs `3000`), its own SQLite database (`sahibinden.db`), and its own persistent browser profile.

---

## Key Features
- **Favori Aramalar Sync**: Reads your saved searches from `banaozel.sahibinden.com/favori-aramalar` via cookie-authenticated Playwright OR 1-click Chrome Tampermonkey Userscript.
- **Arama Name as Telegram Title**: Every Telegram notification puts your **Arama Adı** as the bold header title at the top (instead of a raw listing link), with clean tappable buttons (`🔗 İlanı Aç` / `🔍 Aramayı Aç`) underneath.
- **Price-Drop & Deal Tracking**: Records price history for every listing and alerts you with `📉 FİYAT DÜŞTÜ` when a tracked listing drops in price, or `🔥 FIRSAT İLAN` when a listing is at or below your Target Price.
- **Negative Keyword Filtering**: Automatically ignores listings containing words like `ağır hasarlı`, `pert`, `taksi çıkması`, etc.
- **Silent First-Scan Baseline**: Indexes existing listings on the first scan without spamming your phone, then alerts live on all future listings.
- **2-Way Telegram Bot**: Send `/status`, `/list`, `/scan`, `/sync`, `/pause`, `/resume` right from Telegram.
- **Quiet Hours & Jitter**: Configurable scan interval, random jitter, and quiet hours to keep Sahibinden access gentle.

---

## Deploying on TrueNAS SCALE

1. Copy this standalone folder (`sahibinden-alerts`) to its own TrueNAS dataset (for example `/mnt/tank/apps/sahibinden-alerts`).
2. Create `.env` from `.env.example`:
   ```bash
   cp .env.example .env
   ```
   Optionally set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, and `APP_PASSWORD` (you can also configure Telegram directly in the Web UI).
3. Start the container:
   ```bash
   docker compose up -d --build
   ```
4. Open the Web UI at `http://<truenas-ip>:3001`.

### Checking Dockerfiles & Containers in TrueNAS SCALE UI
- **TrueNAS SCALE 24.10 (Electric Eel) & newer (native Docker Compose)**:
  - Go to **Apps** → Click the **⋮** menu (or **Discover Apps → Custom App → Install via YAML**) or inspect running workloads under **Apps → Installed Applications** (custom compose stacks created via CLI also appear under **Apps** or can be viewed in **System → Shell** with `docker ps`, `docker logs -f sahibinden-live-alerts`, and `docker compose` inside your dataset directory).
- **TrueNAS SCALE 24.04 (Dragonfish) & older (Kubernetes / Dockge)**:
  - If you deployed via **Dockge** or **Portainer** from TrueNAS Apps, open the Dockge/Portainer Web UI to view and edit `compose.yaml` and container logs; otherwise open **System Settings → Shell** to view `Dockerfile` and `docker-compose.yml` directly in your dataset path.
