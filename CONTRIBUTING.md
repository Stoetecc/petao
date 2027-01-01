# Contributing to Petao

Thanks for your interest in contributing to **Petao**! Whether you are fixing a bug, improving translations, tuning the analytics engine, or extending sports support, this guide explains how to get set up and keep changes consistent with the codebase.

> **Architecture & AI-agent conventions:** Read [`AGENTS.md`](AGENTS.md) and [`docs/CONTEXT.md`](docs/CONTEXT.md) before making non-trivial changes. They document the system map, change impact matrix, and step-by-step patterns for adding new sports.

---

## Development Setup

### Prerequisites
- **Node.js 22 LTS** and `npm`
- **Optional (Wear OS):** JDK 17 + Android SDK for building and testing `wear/`

### Run Locally

```bash
npm install
cp .env.example .env
npm run dev
```

- **Vite client:** `http://localhost:5173` (proxies `/api` → `http://127.0.0.1:4010`)
- **Hono API:** `http://localhost:4010`

---

## Codebase Conventions

- **Branches & Commits:** Use descriptive branch names (`feat/<slug>`, `fix/<slug>`, `refactor/<slug>`, `docs/<slug>`) and [Conventional Commits](https://www.conventionalcommits.org/).
- **SQLite Migrations (Critical):** Never rely on `drizzle-kit push` or `drizzle-kit migrate` at runtime. Any schema change in `src/server/db/schema.ts` must include a manual, idempotent SQL migration (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, or `PRAGMA table_info` checks) in `src/server/db/migrate.ts` that preserves existing user data.
- **Timezones:** Never slice UTC timestamps directly (`new Date().toISOString().slice(0, 10)`). Always use the timezone-aware helpers in `src/server/utils/time.ts` so day cutoffs respect `TZ`.
- **i18n Parity (`ES` / `EN`):** Every new user-facing string in the React UI must be added to both `src/client/i18n/locales/es.json` and `src/client/i18n/locales/en.json` (and `glossary.{es,en}.json` for new technical terms). `tests/i18n-parity.test.ts` enforces 1:1 key parity.
- **Modularity:** Keep files cohesive and under ~800 lines; extract shared pure helpers into `src/shared/`.
- **Optional Local LLM:** Coach / LLM features must degrade cleanly when no OpenAI-compatible `/v1` server is configured or reachable, without silently fabricating heuristic text.
- **Documentation:** Update `docs/CONTEXT.md` when adding modules, routes, or tables, and update `docs/COMO_FUNCIONA_PETAO.md` when changing formulas, thresholds, or Coach behavior.

---

## Verification Before Opening a PR

Run the standard verification suite and ensure everything passes:

```bash
npm run typecheck   # Strict TypeScript check (client + server + shared)
npm test            # Full Vitest unit, integration, UI & contract suite
npm run build       # Production Vite + server TypeScript build
```

When relevant to your changes, also run:

```bash
npm run test:e2e    # Playwright mobile E2E suite against dist/
```

For Wear OS changes (`wear/`):

```bash
cd wear && ./gradlew testDebugUnitTest
```

---

## Pull Request Process

1. Fork the repository and create a branch from `main`.
2. Keep PRs focused on a single bug fix, feature, or refactor.
3. Add or update unit/integration tests covering your changes.
4. Fill out the pull request template checklist and explain **what** changed and **why**.
