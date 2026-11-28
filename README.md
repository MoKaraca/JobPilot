# JobPilot AI — Personal Career Twin, Erasmus+ Staj & Auto-Apply Bot (TrueNAS SCALE)

A self-hosted, Dockerized personal AI job-hunting & internship application bot powered by **Mistral AI** and **Playwright** that:
- **Uses Mistral AI (`mistral-small-latest`, `mistral-medium-latest`, `mistral-embed`):** Configure `MISTRAL_API_KEY` via `.env` or directly in the Web UI Settings with live connection testing and daily token tracking.
- **International Internships (Erasmus+ Staj) Toggle:** One-click header toggle switches between domestic Turkish roles, European/Remote Erasmus+ traineeships, or both—complete with University/GPA/Learning Agreement profile fields, Erasmus+ fit scoring, and EU-wide internship discovery.
- **High-Signal Job Discovery:** Queries zero-auth public JSON APIs across Direct ATS company boards (Greenhouse, Lever, Ashby, SmartRecruiters, Workable), Arbeitnow (EU), Remotive/Himalayas/Jobicy (Remote EU), LinkedIn (`f_E=1` EU & TR internships + external ATS extraction), Kariyer.net, Toptalent, and Youthall.
- **Multi-Step Auto-Apply Engine:** Detects exact ATS strategy per posting and handles Apply CTAs, embedded `<iframe>` forms, Lever resume auto-parse overwrite protection, Ashby button groups, ARIA comboboxes, grouped radio buttons, validation checks, and post-submit confirmation verification.
- **Inline Q&A Recovery:** Never invents answers—when a form asks an unrecorded required question, the bot pauses cleanly, surfaces the exact question in the Command Center, saves your answer permanently into Semantic Memory, and lets you retry with one click.

---

## Deploying on TrueNAS SCALE

1. Copy this folder (`Personal-bot`) onto a TrueNAS dataset (for example `/mnt/tank/apps/personal-bot`).
2. Create a `.env` file from `.env.example`:
   ```bash
   cp .env.example .env
   ```
   Fill in `MISTRAL_API_KEY`, a strong `APP_PASSWORD`, and optional SMTP settings (or configure Mistral & SMTP inside the Web UI Settings tab).
3. Build and start the container:
   ```bash
   docker compose up -d --build
   ```
4. Access the dashboard at `http://<truenas-ip>:3000`.

### Accessing Outside Your Local Network Safely
Do **not** forward port `3000` directly on your router. Instead:
- **Option A (Recommended): Tailscale** — Install Tailscale on TrueNAS SCALE and access `http://<truenas-tailscale-ip>:3000`.
- **Option B: Cloudflare Tunnel (`cloudflared`)** — Point a private subdomain to `http://personal-bot:3000` with HTTPS and `APP_PASSWORD` enabled.

---

## Local Development

```bash
npm install
cp .env.example .env
npm run dev
# In another terminal for hot-reloading UI:
npm run dev:web
```

Run tests & build:
```bash
npm test
npm run build
```
