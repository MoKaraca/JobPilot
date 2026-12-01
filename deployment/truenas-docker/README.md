# Deploying JobPilot on TrueNAS SCALE (Docker)

This directory contains everything needed to build and run **JobPilot** as a persistent Docker container or native **Custom App** on **TrueNAS SCALE** (`24.10 Electric Eel`, `25.x`, or any standard Linux Docker Compose host) without duplicating application source code.

---

## Directory Contents

```text
deployment/truenas-docker/
├── Dockerfile                              # Playwright + Node production build image
├── docker-compose.yml                      # Root-context Compose stack (/data + shm_size: 1gb)
├── .env.example                            # Container environment template
├── config/
│   └── truenas-custom-app.example.yaml     # Reference YAML for TrueNAS UI -> Custom App
└── README.md                               # This guide
```

---

## 1. Prepare Datasets on TrueNAS SCALE

In the TrueNAS SCALE web UI (**Datasets**):

1. Select your storage pool (referred to below as `<YOUR_POOL>`, e.g., `/mnt/tank` or `/mnt/apps-pool`).
2. Create an application dataset (for example, `apps/jobpilot`) and two child directories (via Shell or dataset creation):
   - `/mnt/<YOUR_POOL>/apps/jobpilot/repo` — holds the cloned git repository for building updates.
   - `/mnt/<YOUR_POOL>/apps/jobpilot/data` — persistent volume mounted to `/data` inside the container (`bot.db` SQLite database, uploaded static CVs, generated cover letter PDFs, screenshots, and Playwright browser profile).
3. *(Optional)* If you synchronize an Obsidian vault to TrueNAS (for example via Syncthing or SMB), note its dataset path (e.g., `/mnt/<YOUR_POOL>/syncthing/ObsidianBrain`). It will be mounted **read-only (`:ro`)** at `/obsidian-brain`.

```bash
# Example via TrueNAS SSH shell:
mkdir -p /mnt/<YOUR_POOL>/apps/jobpilot/data
```

---

## 2. Clone the Repository & Configure `.env`

SSH into your TrueNAS SCALE host (ensure SSH and Docker are enabled on TrueNAS SCALE 24.10+):

```bash
cd /mnt/<YOUR_POOL>/apps/jobpilot
git clone <repository-url> repo
cd repo

cp deployment/truenas-docker/.env.example deployment/truenas-docker/.env
nano deployment/truenas-docker/.env
```

Update at minimum in `deployment/truenas-docker/.env`:

- `HOST_PORT=3000` *(or another free port on your TrueNAS host)*
- `HOST_DATA_DIR=/mnt/<YOUR_POOL>/apps/jobpilot/data`
- `APP_PASSWORD=<choose-a-strong-password>`
- Your preferred LLM credentials (`AI_PROVIDER=openai_compatible` + `OPENAI_BASE_URL` / `OPENAI_API_KEY`, or `MISTRAL_API_KEY`, or `GEMINI_API_KEY`). You can also leave API keys blank in `.env` and enter them later in the Web UI under **Settings → AI Provider**.

If mounting an Obsidian vault, uncomment the volume line in `deployment/truenas-docker/docker-compose.yml`:

```yaml
    volumes:
      - ${HOST_DATA_DIR:-./data}:/data
      - /mnt/<YOUR_POOL>/syncthing/ObsidianBrain:/obsidian-brain:ro
```

and set `OBSIDIAN_BRAIN_DIR=/obsidian-brain` in `deployment/truenas-docker/.env`.

---

## 3. Build the Container Image

Always build using `deployment/truenas-docker/docker-compose.yml` (which sets `context: ../..` to the repository root so no code is copied or duplicated):

```bash
cd /mnt/<YOUR_POOL>/apps/jobpilot/repo
docker compose -f deployment/truenas-docker/docker-compose.yml build
```

This builds and tags the local image `jobpilot-ai:latest`.

---

## 4. Run the Container (Two Supported Options)

### Option A: Native TrueNAS SCALE "Custom App" (Shows in TrueNAS Apps UI)

TrueNAS SCALE 24.10+ (`Electric Eel` and newer) uses Docker Compose natively for Apps. Registering JobPilot via **Install via YAML** makes it appear in the TrueNAS **Apps** dashboard with start/stop controls, logs, and health status:

1. Build `jobpilot-ai:latest` first using Step 3 above.
2. Open the TrueNAS UI → **Apps** → **Discover Apps** → click the three-dots menu next to **Custom App** → **Install via YAML**.
3. Set **Application Name** to `jobpilot`.
4. Copy the contents of [`config/truenas-custom-app.example.yaml`](config/truenas-custom-app.example.yaml), replace `/mnt/<YOUR_POOL>/apps/jobpilot/data` (and `APP_PASSWORD` + optional Obsidian `:ro` mount) with your actual paths, and click **Save**.
   - Keep `pull_policy: never` so TrueNAS uses your locally built `jobpilot-ai:latest` image instead of trying to pull from Docker Hub.
   - Keep `shm_size: "1gb"` so headless Chromium does not crash on complex career portals.

### Option B: Direct Docker Compose CLI

If you prefer managing the container directly via CLI:

```bash
cd /mnt/<YOUR_POOL>/apps/jobpilot/repo
docker compose -f deployment/truenas-docker/docker-compose.yml up -d
```

Check container health and logs:

```bash
docker compose -f deployment/truenas-docker/docker-compose.yml ps
docker compose -f deployment/truenas-docker/docker-compose.yml logs -f
```

---

## 5. Updating & Migrating Without Losing Data

All user data (`bot.db`, memories, saved documents, uploaded CVs, and settings) lives exclusively inside `/data` (mapped to `HOST_DATA_DIR` on your ZFS dataset), completely outside the image and repository directory.

### Updating to a New Version

```bash
cd /mnt/<YOUR_POOL>/apps/jobpilot/repo
git pull
docker compose -f deployment/truenas-docker/docker-compose.yml build
```

- If running via **Option A (TrueNAS Custom App)**: In TrueNAS UI → **Apps** → select `jobpilot` → click **Stop**, then **Start** (it immediately boots the newly built `jobpilot-ai:latest` image against your existing `/data` volume and applies any SQLite schema migrations automatically).
- If running via **Option B (Docker Compose CLI)**:
  ```bash
  docker compose -f deployment/truenas-docker/docker-compose.yml up -d
  ```

### Migrating From an Earlier Root-Level Compose Setup

If you previously ran `docker-compose.yml` from the repository root with `./data:/data`:

1. Stop the old container (`docker stop personal-ai-job-bot && docker rm personal-ai-job-bot` or stop the existing Custom App in TrueNAS UI).
2. Point `HOST_DATA_DIR` (or the Custom App YAML `/data` host volume) to your **existing** `data` directory containing `bot.db` and `cvs/`.
3. Build `jobpilot-ai:latest` and start the updated stack — all existing jobs, CVs, memories, and settings are preserved automatically.

---

## 6. Network & Security Recommendations

- **Do not expose port `3000` directly to the public internet without authentication.**
- Always set `APP_PASSWORD` in `.env` / Custom App environment variables (JobPilot uses 90-day HMAC-signed tokens so container restarts do not invalidate your browser session).
- For remote access outside your home/office LAN, use a private mesh VPN (such as **Tailscale** or **WireGuard**) or place JobPilot behind a TLS reverse proxy (Caddy / Nginx Proxy Manager / Cloudflare Tunnel).
