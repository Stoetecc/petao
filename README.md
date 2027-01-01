# Petao

[![CI](https://github.com/Stoetecc/petao/actions/workflows/ci.yml/badge.svg)](https://github.com/Stoetecc/petao/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Stoetecc/petao?color=10b981)](https://github.com/Stoetecc/petao/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node 22](https://img.shields.io/badge/Node.js-22_LTS-339933?logo=node.js&logoColor=white)](Dockerfile)
[![Docker](https://img.shields.io/badge/Docker-amd64_%7C_arm64-2496ED?logo=docker&logoColor=white)](docker-compose.yml)

Self-hosted, offline-first PWA (plus native Wear OS companion app) for **strength**, **indoor climbing**, and **GPS cardio** tracking, body composition, biometric health telemetry, and **local-LLM physiological coaching**.

> **Languages:** Full **English & Spanish (`EN` / `ES`)** UI with independent regional date/time preferences. · [Leer en español](README.es.md) · [Manual de usuario completo (ES)](docs/GUIA_USUARIO.md) · [Changelog](CHANGELOG.md)

> **Applied AI & Agentic Engineering Showcase:** Petao is a **~182,000-LOC** production system (TypeScript, React 19 PWA, SQLite WAL, native Kotlin Wear OS app, and a **12-tool local-LLM physiological coach**) architected, specified, verified, and shipped by one builder (**Stoetecc**) **100% through orchestrated AI coding agents** (`254` squash-merged PRs up to `#319` in 23 days — zero hand-written source code).
> - **[Case Study: Building Petao with AI Coding Agents](docs/BUILDING_WITH_AGENTS.md)** — dual-forge worktree workflow, context engineering (`AGENTS.md` / `CONTEXT.md`), and 5 real agent failure modes closed with deterministic CI gates.
> - **[LLM Evals & Monte Carlo Benchmarks](docs/EVALS_AND_BENCHMARKS.md)** — zero-PII multi-model benchmarks on 12 GB consumer VRAM (`129/129` `numberCheck` grounding, live surgical repair trace, `digest` vs `full` KV-cache ablation, and `0/30` null-tag FDR calibration).

![Petao — Train Dashboard](docs/assets/train-desktop-en.png)

| Routes & GPS Telemetry (`/routes`) | Biometric Readiness (`/health`) | Verified Local-LLM Coach (`/coach`) |
|---|---|---|
| ![Routes & Cardio](docs/assets/routes-cardio-en.png) | ![Health & Recovery](docs/assets/health-readiness-en.png) | ![AI Coach](docs/assets/coach-verified-report-en.png) |

---

## Features by Module

1. **Train (`/` — `emerald`)**:
   - Live **strength** sessions (`sets × reps × kg × RIR`, warmup/dropset/failure tags, assisted/bodyweight/custom load modes, inter-set rest timer with Screen Wake Lock) and **indoor climbing** sessions (color circuits + French/Fontainebleau grades + pre-workout route plans).
   - Persistent offline queue, previous-performance hints by exercise & equipment, automatic `e1RM` PR detection, optional private draft sync to **Hevy**, soundtrack matching, and post-workout AI debriefs.
2. **Planning & Routine Studio (`/routines` — `orange`)**:
   - Fixed weekly or rolling routine sequences, curated ~67-exercise library across **14 macro muscle groups and 31 anatomical subgroups**, MEV/MAV coverage auditing, climbing-antagonist gap detection, and one-click procedural or LLM patch proposals.
3. **Routes & Cardio (`/routes` — `teal`, optional)**:
   - Interactive GPS route maps (CARTO + offline radar fallback), GPX/TCX import & export, kilometer splits, HR zones, cardiac drift, `O(N)` Best Efforts (`400m` to Half Marathon), and longitudinal aerobic efficiency (`meters/beat`).
4. **Body & Composition (`/body` — `cyan`)**:
   - Weight (with 14-day EMA plateau detector), body fat %, muscle mass, circumferences with configurable `ntfy` measurement reminders, FFMI, lean mass, BMR, and relative strength ratios.
5. **Health & Wearables (`/health` — `sky`, optional — off by default)**:
   - Supports **Google Health API v4** (OAuth 2.0 + hourly/wakeup sync), direct **Health Webhook** (`POST /api/webhooks/health`), or manual logging for steps, sleep stages, SpO₂, respiratory rate, nocturnal skin-temperature deviation, resting HR, and HRV, plus daily micro check-ins (energy, stress, custom lifestyle tags, joint/muscle discomfort).
6. **Analytics Engine 2.0 & AI Coach (`/coach` — `violet`, optional — off by default)**:
   - **Statistical Rigor**: unified autonomic readiness (robust 30-day median ± MAD), decoupled ACWR, AR(1)-adjusted correlations, permutation/Mann-Whitney tests, Benjamini-Hochberg FDR, bootstrap CIs, and Theil-Sen trends.
   - **Agentic Local LLM**: OpenAI-compatible `/v1` client (designed for **LM Studio** on LAN + local Nomic embeddings), multi-turn investigator tool loop, deterministic numeric verification (`numberCheck`) with surgical repair, walk-forward hypothesis testing (*Scientist / Playbook*), SSE streaming chat, and `ntfy` morning/evening reports.
7. **Annual Petao Wrapped (`/wrapped/:year`)**:
   - Interactive story slides, RPG character card, and downloadable poster summarizing annual PRs, volume, GPS routes, biometric habits, and top workout tracks.
8. **Wear OS Companion (`wear/`) & External API (`/api/v1/*`)**:
   - Native Kotlin + Jetpack Compose Wear OS app (`app.petao.wear`) with 6-digit PIN pairing, bidirectional live-workout sync (`uid`-level merge), quick tile, and ongoing rest-timer notification, backed by token-authenticated `/api/v1/*` endpoints.

---

## Architecture

```mermaid
flowchart LR
  PWA["React 19 PWA (Vite + Tailwind v4)"] <-->|"HTTP / SSE + Offline SWR"| API["Hono Server (:4010)"]
  Wear["Wear OS App (Kotlin / Compose)"] <-->|"Live Sync /api/v1"| API
  API <-->|"Drizzle ORM + better-sqlite3"| DB[("SQLite WAL (petao.db)")]
  Cron["node-cron Scheduler"] -->|"Hourly / Wakeup / 04:00 Backup"| API
  API <-->|"OAuth 2.0 / Webhook / GPX"| GHealth["Google Health / Wearables"]
  API <-->|"OpenAI /v1 + Embeddings"| LLM["Local LLM (LM Studio on LAN)"]
  API -->|"JSON Push Alerts"| Ntfy["ntfy Server"]
```

### Technical Highlights
- **Zero-Cloud Single Binary / Container**: Node.js 22 LTS + Hono + `better-sqlite3` (WAL) serving both the REST/SSE API and the compiled React 19 SPA on port `4010` within a `512 MB` memory footprint (`linux/amd64` and `linux/arm64`).
- **Manual Idempotent SQLite Migrations**: Runtime never relies on `drizzle-kit push`; every schema evolution is explicit idempotent SQL (`IF NOT EXISTS` / `PRAGMA table_info`) in [`src/server/db/migrate.ts`](src/server/db/migrate.ts), paired with daily hot backups via `sqlite.backup()`.
- **Timezone-Safe Day Cutoffs**: Sleep windows, daily check-ins, and workouts strictly respect `TZ` (`Europe/Madrid` by default) via [`src/server/utils/time.ts`](src/server/utils/time.ts) — never raw UTC slices.
- **Offline-First Gym Reliability**: Vite-generated precache manifest, Stale-While-Revalidate API cache in [`public/sw.js`](public/sw.js), and an atomic offline workout submission queue ([`src/client/lib/offline-workout-queue.ts`](src/client/lib/offline-workout-queue.ts)).
- **Coach Benchmark Harness**: `npm run coach:bench` evaluates agentic vs. single-pass coaching strategies across historical datasets, measuring numeric verification pass rates, latency, and token usage.

---

## AI Engineering & Verification Pipeline

Rather than stuffing raw JSON into a cloud LLM and trusting its arithmetic, Petao runs a **verified agentic pipeline** tuned for consumer **12 GB VRAM** hardware:

```mermaid
flowchart LR
  DB["SQLite WAL<br/>(90-day Feature Map)"] --> Inv["1. Investigator Loop<br/>(12 typed read tools)"]
  Inv --> San["2. Note Sanitizer<br/>(strips &lt;think&gt; &amp; stray JSON)"]
  San --> Synth["3. Structured Synthesis<br/>(JSON Schema)"]
  Synth --> Ver["4. Deterministic Verifier<br/>(numberCheck + evidenceRefs<br/>+ 5-gram loop guard)"]
  Ver -->|"pass"| Out["Verified Report<br/>(SSE + Cache)"]
  Ver -->|"issues"| Rep["5. Surgical Repair<br/>(targeted error feedback)"]
  Rep --> Ver
```

| Evaluation Highlight (Zero-PII Synthetic Harness) | Result | Source |
|---|---:|---|
| **`numberCheck` numeric grounding** (`gemma-4-12b-qat`, 4 archetypes / 6 total runs) | **83/83** (**129/129** total, `100%`) | [`docs/EVALS_AND_BENCHMARKS.md`](docs/EVALS_AND_BENCHMARKS.md) |
| **Citation fidelity** (`verifiedRefs` / invalid in final output) | **35 / 0** (51 / 0 total) | [`docs/EVALS_AND_BENCHMARKS.md`](docs/EVALS_AND_BENCHMARKS.md) |
| **Context-engineering ablation** (`digest` + tools vs `full` dump, case `2026-09-11`) | **-25.5% latency**, **+67% citations** | [`docs/EVALS_AND_BENCHMARKS.md`](docs/EVALS_AND_BENCHMARKS.md) |
| **Monte Carlo null-hypothesis FDR** (`MC1` tags / `MC2` water-masked plateau days) | **0/30** (`0.0%`) / **0/1,725 days** (`0.0%`) | [`docs/EVALS_AND_BENCHMARKS.md`](docs/EVALS_AND_BENCHMARKS.md) |
| **Cross-stack & i18n CI gates** (Vitest · Kotlin JUnit · golden sync · AST i18n) | **681** TS · **18** KT · **35** vectors · **2,457** keys | [`docs/BUILDING_WITH_AGENTS.md`](docs/BUILDING_WITH_AGENTS.md) |

> Open limitations surfaced by the same harness (including `MC3_volume_curve_flat_fpr` at `2/20` and `12 GB VRAM` MoE offload behavior) are documented transparently in [`docs/EVALS_AND_BENCHMARKS.md`](docs/EVALS_AND_BENCHMARKS.md).

---

## Getting Started (Self-Hosting)

### Option 1: Docker Compose (Recommended)

```bash
cp .env.example .env
# Optional: edit .env (set TZ, PETAO_USERNAME, or leave PETAO_PASSWORD empty for first-boot UI setup)
docker compose up -d --build
```

By default, `docker-compose.yml` binds to **`127.0.0.1:4010`** and persists data in `./data` (`petao.db` and `backups/`).

#### Zero-Config HTTPS on Your Personal Hardware with Tailscale (Recommended)
Mobile browsers require a **Secure Context (`https://`)** to enable **PWA installation, offline Service Worker caching, and Screen Wake Lock** during workouts. Because Petao listens on `127.0.0.1:4010`, you can publish it privately to your devices with valid TLS in **one command** — no router port forwarding or Nginx/Caddy setup required:

```bash
tailscale serve --bg 4010
```

Open the `https://<your-machine>.<your-tailnet>.ts.net` URL shown by Tailscale on your phone or watch, set your password on first boot, and install the PWA.  
*(Alternatively, point any host reverse proxy such as Caddy, Nginx, or Cloudflare Tunnel at `http://127.0.0.1:4010`. If your container needs `extra_hosts` to reach local host services, copy `docker-compose.override.example.yml` to `docker-compose.override.yml`.)*

### Option 2: Local Development

```bash
npm install
cp .env.example .env
npm run dev
```

- **Vite client**: `http://localhost:5173` (proxies `/api` → `http://127.0.0.1:4010`)
- **Hono API**: `http://localhost:4010`

### Configuration Reference

| Variable / Setting | Where | Description |
|---|---|---|
| `PORT` | `.env` | HTTP server port (default `4010`) |
| `DATA_DIR` | `.env` | SQLite database & hot-backups directory (default `./data`) |
| `TZ` | `.env` | IANA timezone for day, sleep & workout boundaries (default `Europe/Madrid`) |
| `PETAO_USERNAME` | `.env` | Single-user display name (default `admin`) |
| `PETAO_PASSWORD` | `.env` | Optional initial password (if empty, first-boot UI prompts password creation) |
| `LLM_BASE_URL` / `LLM_MODEL` | `.env` or `/settings` | Optional seed for an OpenAI-compatible `/v1` server (default `http://localhost:1234/v1`) |
| UI language (`EN`/`ES`), Health module, Google Health OAuth, AI Coach, `ntfy`, Hevy, CARTO, API tokens & Wear OS PIN | `/settings` | All optional integrations start disabled on fresh installs and are configured directly in the UI |

---

## Forking & Extending Sports (AI-Agent Ready)

Petao is structured so developers and **AI coding agents** (Claude Code, Codex, Cursor, Antigravity, etc.) can safely customize or add new sports in a fork:

- **[`AGENTS.md`](AGENTS.md)** — Repository rules, SQLite migration invariants, i18n parity constraints, and a step-by-step **Guide for Forks: Adding New Sports** covering Petao's two activity architectures:
  1. **Endurance / Cardio / GPS sports** *(swimming, cycling, rowing, trail running, etc.)*: extend `CardioActivitySubtype` in [`src/shared/types/fitness.ts`](src/shared/types/fitness.ts), activity classifiers in `cardio-overview.ts` / `workout-filter.ts`, and `es.json` + `en.json` labels.
  2. **Interactive live-logged sports** *(racket sets, combat rounds, CrossFit WODs — analogous to Strength sets or Climbing routes)*: add a child table in [`src/server/db/schema.ts`](src/server/db/schema.ts) + idempotent SQL in [`src/server/db/migrate.ts`](src/server/db/migrate.ts), extend the live draft & offline queue, add an active session panel under `src/client/components/fitness/sessions/`, and optionally expose an inspection tool to the AI Coach.
- **[`docs/CONTEXT.md`](docs/CONTEXT.md)** — L1 system map + **Change Impact Matrix (*Hits / Does not hit*)** so agents immediately know every file affected by any change.

### Verification Suite

```bash
npm run typecheck   # Strict TypeScript check (client + server + shared)
npm test            # Vitest unit, integration, UI, soak & cross-stack contract suite
npm run build       # Production Vite + server build
npm run test:e2e    # Playwright E2E offline PWA / SW / CSP suite against production dist/
```

---

## License

[MIT](LICENSE) © 2026–2027 Stoetecc (@Stoetecc)
