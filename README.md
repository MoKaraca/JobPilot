# JobPilot — Self-Hosted AI Career & Internship Assistant

JobPilot is a self-hosted, fact-guarded AI career discovery, application tailoring, and writing assistant built with TypeScript, Node.js (`node:sqlite`), React, and Playwright.

It works for **any career discipline** (engineering, data, cybersecurity, product, design, finance, marketing, operations) and supports both **internship / student searches** (Türkiye domestic *staj / aday mühendis / İME* and international / Erasmus+ traineeships) and **full-time job searches**.

> **Business Administration Edition (`business-administration-job-pilot` branch):** This branch is pre-configured out of the box for **Business Administration** students and early-career graduates. Fresh databases start with bilingual TR + EN search keywords (`Business Administration Intern`, `İşletme Stajyeri`, `Finance`, `Marketing`, `Human Resources`, `Operations`, `Supply Chain`, `Business Analyst`, `Management Trainee`), expanded bilingual query planning (including Accounting/Audit, Consulting/Strategy, and Business Development), high-yield Türkiye/EU internship boards (`Kariyer.net`, `Youthall`, `Toptalent`, `LinkedIn`, `Direct ATS`, `Arbeitnow`), consumer/fintech/e-commerce/enterprise ATS company boards, and an optional **Business Admin Preset** in **Settings → Excluded Title Keywords**.

---

## Key Features

- **Multi-Source Job & Internship Discovery**
  - **Direct ATS APIs:** Greenhouse, Lever (US & EU), Ashby, Workable, and SmartRecruiters.
  - **Türkiye Portals:** Kariyer.net (with detail-page inspection for generic *Uzun Dönem Stajyer* / *Aday Mühendis* listings), Savunma Kariyer / Vizyoner Genç, Youthall (internships & corporate talent programs), Toptalent, plus opt-in legacy portals.
  - **International & Remote Feeds:** LinkedIn Guest API (TR & EU), Arbeitnow, Remotive, Himalayas, Jobicy, Erasmus Careers, and custom **University Career-Center / Technopark / Company Career URLs** (fast deterministic HTML/JSON-LD extraction with optional Playwright + AI fallback).
  - **Bilingual Terminology Engine:** Recognizes Turkish & English variations (including ASCII-typed Turkish postings) across *staj*, *uzun dönem staj*, *kısa dönem staj*, *zorunlu staj*, *aday mühendis*, *işletmede mesleki eğitim (İME / 7+1 / 3+1)*, *yarı zamanlı öğrenci*, *genç yetenek / young talent*, *werkstudent*, and *working student*.
- **Granular Source-Level Telemetry**
  - Every scan logs and displays per-source funnel counters distinguishing sources that return `0` raw listings (`EMPTY`), sources that fail (`FAIL`) or hit rate limits (`429`), listings filtered out (`non-intern`, `off-query`, `excluded/noise`, `out-of-scope`), duplicates (`seen_jobs` + cross-board `company + title`), and newly added roles.
- **Career Writing Studio & Assistant**
  - **Strict Separation of Facts vs. Style:** Factual knowledge (Profile + SQLite Memories + synchronized Obsidian Brain) is kept separate from your **Writing-Style Profile** (tone, sentence cadence, English vs. Turkish phrasing, and anti-AI-slop rules) so stylistic samples never distort factual claims.
  - **6 Tailored Document Capabilities:**
    1. Internship motivation letters
    2. Job application cover letters
    3. Customized application emails (with `Subject:` / `Konu:`)
    4. Company-specific short introductions
    5. Responses to open-ended application questions (e.g., Ashby / Greenhouse prompts)
    6. CV summaries & professional introductions
  - **Anti-Fabrication & Missing-Fact Reporting:** Never invents employers, skills, projects, GPAs, or certifications. Unverified requirements are omitted and surfaced in a `Missing / Unverified Details` callout.
  - **Inline Editing, Refinement & Attachment:** Edit drafts directly, refine with natural feedback, save to your document library, or attach directly to a pipeline job and compile a clean UTF-8 Cover Letter PDF.
- **Static Master CV Routing & Hybrid Form Automation**
  - Upload static PDF CVs (`EN`, `TR`, or custom slots) — JobPilot never alters your CV layout, automatically selecting the matching language PDF per job while generating tailored cover letter PDFs without spawning Chromium.
  - Optional Playwright form-filling engine for Greenhouse, Lever, Ashby, Workable, SmartRecruiters, LinkedIn Easy Apply, and generic career forms (with Dry Run mode and automatic CAPTCHA/anti-bot safety halt).
- **Universal LLM Support**
  - Works with **any OpenAI-compatible API** (OpenAI, OpenRouter, Groq, DeepSeek, local Ollama / vLLM), **Mistral AI**, or **Google Gemini**.

---

## Architecture & Repository Layout

```text
Personal-bot/
├── src/
│   ├── automation/       # Playwright browser pool, ATS detectors & form fillers
│   ├── brain/            # AI client, Writing-Style Profile, Assistant, Tailor, Obsidian sync
│   ├── db/               # Built-in node:sqlite WAL schema, migrations & repositories
│   ├── scanners/         # Bilingual query planner, TR/EU scanners & funnel diagnostics
│   ├── services/         # Two-tier cron scheduler & optional SMTP alert notifier
│   ├── web/              # React 19 + Tailwind v4 frontend (Dashboard, Pipeline, Studio, Brain, Settings)
│   ├── config.ts         # Environment & data directory bootstrap
│   └── server.ts         # Express REST API & static production bundle server
├── tests/                # Vitest unit & integration test suites
├── deployment/
│   └── truenas-docker/   # Isolated Docker & TrueNAS SCALE deployment configuration + guide
├── .env.example          # Standalone environment configuration template
├── package.json
└── README.md
```

---

## Prerequisites

- **Node.js `>= 22.5.0`** (**Node.js 24 LTS** recommended — uses Node's built-in `node:sqlite` module with zero native C++ compilation required).
- **npm `>= 10`**.
- **Playwright Chromium** *(optional for API/HTTP scanning and Writing Studio; required only for browser-fallback scrapers and automated form filling)*.

> **Docker / TrueNAS Users:** If you prefer containerized deployment on Docker or TrueNAS SCALE, see [`deployment/truenas-docker/README.md`](deployment/truenas-docker/README.md).

---

## Standalone Installation

1. **Clone the repository and install dependencies:**

   ```bash
   git clone <repository-url> jobpilot
   cd jobpilot
   npm install
   ```

2. **(Optional) Install Playwright Chromium for browser fallback & form filling:**

   ```bash
   npx playwright install chromium
   ```

3. **Create your environment file:**

   ```bash
   cp .env.example .env
   ```

---

## Environment Configuration

All settings in `.env` are optional if you prefer configuring them interactively through the Web UI (**Settings** tab). Key variables in `.env`:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port for the Express API and web dashboard. |
| `DATA_DIR` | `./data` | Persistent storage directory for SQLite (`bot.db`), uploaded CVs, PDFs, and screenshots. |
| `APP_PASSWORD` | *(empty)* | Optional password gate for the web UI. Set a strong password whenever binding to a LAN/VPN interface. |
| `OBSIDIAN_BRAIN_DIR` | *(empty)* | Optional path to a local Obsidian vault or Markdown folder for factual & voice synchronization. |
| `AI_PROVIDER` | `openai_compatible` | `openai_compatible`, `mistral`, or `gemini`. |
| `HEADLESS` | `true` | Run Playwright Chromium headlessly (`false` opens visible browser windows during local debugging). |

---

## Database Setup

No manual database installation or migration commands are needed:

- On startup, JobPilot automatically creates `DATA_DIR` (`./data` by default) along with `cvs/`, `pdfs/`, `screenshots/`, `uploads/`, and `browser-profile/`.
- `src/db/database.ts` initializes `bot.db` in SQLite **WAL (`Write-Ahead Logging`)** mode and runs idempotent column/table migrations (`profile`, `memories`, `voice_samples`, `jobs`, `saved_documents`, `applications`, `scan_runs`, `automation_settings`, `cv_files`).
- To back up or migrate your instance, copy the `DATA_DIR` directory (specifically `bot.db` and `cvs/`).

---

## LLM Provider Configuration

You can configure your LLM provider either in `.env` or live in **Settings → AI Provider** (use **Save & Test Connection** to verify latency and credentials):

1. **OpenAI-Compatible API (`AI_PROVIDER=openai_compatible`):**
   - **OpenAI:** `OPENAI_BASE_URL=https://api.openai.com/v1`, `OPENAI_FAST_MODEL=gpt-4o-mini`, `OPENAI_SMART_MODEL=gpt-4o`
   - **OpenRouter:** `OPENAI_BASE_URL=https://openrouter.ai/api/v1`, `OPENAI_FAST_MODEL=google/gemini-2.5-flash`
   - **Groq:** `OPENAI_BASE_URL=https://api.groq.com/openai/v1`, `OPENAI_FAST_MODEL=llama-3.3-70b-versatile`
   - **DeepSeek:** `OPENAI_BASE_URL=https://api.deepseek.com/v1`, `OPENAI_FAST_MODEL=deepseek-chat`
   - **Ollama (Local):** `OPENAI_BASE_URL=http://127.0.0.1:11434/v1`, `OPENAI_FAST_MODEL=qwen2.5:14b` *(no API key required for local endpoints)*
2. **Mistral AI (`AI_PROVIDER=mistral`):**
   - Set `MISTRAL_API_KEY` (`mistral-small-latest` / `mistral-medium-latest` / `mistral-embed`).
3. **Google Gemini (`AI_PROVIDER=gemini`):**
   - Set `GEMINI_API_KEY` (`gemini-2.5-flash` / `text-embedding-004`).

---

## Obsidian Brain & Markdown Knowledge Integration

JobPilot works out of the box using profile fields, CV PDF/text imports, and manual memory entries. If you maintain a Markdown knowledge vault (such as Obsidian), point `OBSIDIAN_BRAIN_DIR` (or **Settings → Obsidian Brain Path**) to your vault folder:

- **Supported Vault Structures:**
  1. **Structured Brain v2 (`core/`, `projects/`, `private/`):**
     - Reads above `<!-- WORKSPACE -->` (or `## AI Brief`) so scratch logs never leak into employer prompts.
     - Notes with `publishable: false` or `type: project-archive` automatically populate **Hold-Vault Exclusions** (preventing the AI from claiming unfinished or archived projects as shipped).
     - Notes with `publishable: true` and structured `core/` notes (`academics.md`, `career-and-cv.md`, `people.md`) sync into categorized factual memories (`education`, `skill`, `project`, `experience`, `achievement`, `preference`).
     - Notes tagged `voice` or `ai-rules` feed stylistic rules into the **Writing-Style Profile** without polluting factual memories.
  2. **Generic Markdown Folder:** Recursively indexes `.md` files into searchable `obsidian_brain` memories.
- **Defense-in-Depth Privacy Protection:**
  - Any file inside `private/`, prefixed `01-` / `09-` / `10-`, or carrying `privacy: strictly-private` / `private: true` in YAML frontmatter is **hard-blocked before parsing** and never enters SQLite or LLM prompts.

---

## Running the Application

### Production Build & Start

```bash
npm run build
npm start
```

Open `http://localhost:3000` in your browser.

### Development Mode

Run the backend watcher and Vite dev server in two terminals:

```bash
# Terminal 1 — Express API server (port 3000)
npm run dev

# Terminal 2 — Vite React HMR server
npm run dev:web
```

### Running Tests & Typecheck

```bash
npm run typecheck
npm test
```

---

## Recommended First-Time Setup Workflow

1. Open **Settings** → select your **AI Provider**, click **Save & Test Connection**, choose your **Search Scope** (`Turkey Domestic`, `EU / International`, or `Both`), toggle **Strict Internships / Staj Only** (or leave unchecked for full-time roles), and enter your **Search Keywords** (plus optional **Excluded Title Keywords**).
2. Open **Profile & Brain** → fill your core profile, upload your static **Master CV PDF(s)**, add **2–4 Voice Samples** (in English and/or Turkish so the Writing-Style Profile learns your natural cadence), and optionally sync your Obsidian vault or import your CV PDF.
3. Open **Dashboard** or **Pipeline** → click **Scan Sources** and inspect the **Scanner Telemetry** table to see raw vs. filtered vs. added counts per source.
4. Open **Assistant → Writing Studio** → pick any discovered job (or paste a custom role/question), inspect matched Brain facts, and generate tailored motivation letters, cover letters, application emails, or Q&A responses in your own voice.

---

## Troubleshooting

- **`ERR_UNKNOWN_BUILTIN_MODULE: node:sqlite`:** Upgrade Node.js to **v22.5+** (Node 24 LTS recommended). Check with `node -v`.
- **Installing on synced virtual drives (Google Drive / OneDrive on Windows):** Virtual filesystem drivers can fail `npm` tar extraction (`TAR_ENTRY_ERROR`). Clone and run `npm install` on a local filesystem path (e.g., `C:\projects\jobpilot` or `~/projects/jobpilot`).
- **Source shows `EMPTY` or `FILT` in Scanner Telemetry:**
  - `EMPTY` (`0 raw`): The board returned no matching cards (or requires Playwright browser fallback — ensure `npx playwright install chromium` was run).
  - `FILT` (`>0 raw`, `0 matched`): Hover over the row in **Scanner Telemetry** to see whether items were dropped as `non-intern` (`i`), `off-query` (`q`), `excluded` (`x`), or `out-of-scope` (`l`). Broaden **Search Keywords** or clear **Excluded Title Keywords** in Settings.
- **LinkedIn `429` State:** LinkedIn's public guest endpoint rate-limits bursts. JobPilot automatically backs off and preserves all other sources; spacing manual scans by 10–15 minutes avoids `429` responses.
