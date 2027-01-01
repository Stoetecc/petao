# Building Petao with AI Coding Agents

> **A production case study in agentic software engineering, context engineering, and deterministic verification.**
> ~182,000 lines of TypeScript, React, SQL, and Kotlin across 520 files — architected, specified, verified, and shipped by one builder (**Stoetecc**) with **zero hand-written source code**.

---

## 1. Premise & Human–Agent Division of Labor

Most public discussions about AI coding stop at toy prototypes or single-file demos. **Petao** tests a harder question: *can a solo builder orchestrate coding agents to ship and maintain a cross-stack, offline-first production system with statistical rigor, a native smartwatch app, and a tool-using local-LLM coach — without introducing silent regressions?*

The answer is yes, **provided you stop treating the agent as a typist and start building an engineering harness around it.**

| Responsibility | Owned by the Human (Stoetecc) | Executed by Coding Agents |
|---|---|---|
| **Product & Domain Design** | Training science, climbing workflows, wearable telemetry UX, offline gym ergonomics | UI implementation in React 19 + Tailwind v4, Wear OS Jetpack Compose views |
| **Architecture & Boundaries** | Module boundaries, `<800 LOC` file budget, dual-architecture sports model, SQLite WAL single-node design | Refactoring oversized files into cohesive submodules, wiring Hono routes & DI |
| **Context Engineering** | Maintaining `AGENTS.md`, `docs/CONTEXT.md` impact matrix, and 1:1 behavioral specs (`docs/COMO_FUNCIONA_PETAO.md`) | Reading targeted context slices before edits, keeping docs & glossary aligned in the same PR |
| **Verification & Invariants** | Defining what "correct" means: `AR(1)` + FDR statistics, `numberCheck`, AST i18n guards, golden sync vectors | Writing unit, property/fuzz, soak, cross-stack contract, and Playwright E2E tests |
| **Adversarial Auditing** | Triggering unfiltered reviews via `.agents/skills/auditoria-objetiva`, daily dogfooding on real hardware | Fixing root causes, running `typecheck` + `test` + `build`, opening and rebasing PRs |
| **Infrastructure & Operations** | Private Forgejo multi-bot governance, LAN local-GPU inference node, ARM64 container budget (`512 MB`) | Generating idempotent migrations, Docker multi-arch builds, and CI workflows |

---

## 2. Auditable Velocity & Dual-Forge Architecture

GitHub shows clean **release snapshots** rather than raw daily commits. That is intentional: day-to-day development happens inside a **private self-hosted Forgejo instance** with an isolated bot identity (`1 issue = 1 isolated git worktree = 1 CI-gated squash PR`), and only sanitized release trees are mirrored to GitHub via `git commit-tree` so zero private infrastructure metadata, internal hostnames, or personal emails ever leak into the public repository.

Here are the exact metrics from the Forgejo `main` branch as of **v1.5.2 (`2027-01-01`)**:

| Metric | Value | Notes |
|---|---:|---|
| **Build window** | 23 calendar days | `2026-12-10` → `2027-01-01` |
| **Merged commits on `main`** | 254 | Squash-merged PRs (highest PR `#319`, `251` unique PR refs) |
| **Commit breakdown** | `105 fix`, `93 feat`, `16 refactor`, `14 docs`, `11 chore`, `5 test`, `4 perf`, `2 style`, `1 ci`, `1 revert`, `2 other` | Bug-fix & hardening discipline matched feature velocity |
| **Application code (`src/`)** | 122,470 LOC across 372 files | `185` server TS, `156` client TS/TSX, `31` shared TS (`39` AI Coach modules) |
| **Wear OS native app (`wear/`)** | 6,083 LOC across 23 Kotlin files | Jetpack Compose, Tiles, Ongoing Activity, PIN pairing |
| **Test suite (`tests/` + `e2e/` + Kotlin)** | 52,559+ LOC across 125 files | `105` Vitest suites (`681` test cases), `5` Playwright E2E flows, `18` Kotlin JUnit `@Test`s |
| **Total TS / TSX / Kotlin footprint** | **181,958 LOC across 520 files** | Measured via `git ls-files` |
| **Bilingual parity (`ES` / `EN`)** | 2,457 leaf translation keys | Enforced 1:1 in CI alongside an AST hardcoded-string guard |

> **Why `105 fix` vs `93 feat` is a strength, not a weakness:** When shipping fast with agents, the difference between a demo and daily-driver software is whether you invest half your cycle in edge-case hardening — offline cold starts, timezone rollovers, concurrency races, and statistical calibration.

---

## 3. Context Engineering: Preventing Agent Drift at 182k LOC

At 182k lines of code, dropping an agent into a repo with a vague prompt guarantees hallucinations, duplicated helpers, and broken invariants. Petao solves this with a **three-tier context hierarchy**:

1. **Tier 1 — Operational Rules (`AGENTS.md`)**: Short, non-negotiable invariants read automatically on every session — idempotent SQLite migrations only (never `drizzle-kit push`), timezone-safe dates (`src/server/utils/time.ts`), strict `ES`/`EN` parity, `<800 LOC` modularity ceiling, controlled LLM errors (never fake heuristic text pretending to be model output), and an explicit guide for extending sports in forks.
2. **Tier 2 — L1 System Map & Impact Matrix (`docs/CONTEXT.md`)**: Maps every domain (`Train`, `Routines`, `Routes`, `Body`, `Health`, `AI Coach`, `Wear OS`) to its SPA route, API endpoint, server service, shared schemas, and external integration — plus a **Change Impact Matrix (*Hits / Does not hit*)** so agents touch every affected layer on the first attempt without grepping the entire repository.
3. **Tier 3 — Natural-Language Behavioral Spec (`docs/COMO_FUNCIONA_PETAO.md`)**: Documents exact thresholds, formulas, filters, and *what the AI Coach sees vs. does not see* in plain language, updated **in the same PR** as any behavioral change.

Combined with the **`<800 LOC` file budget**, every agent task loads a tight, cohesive slice of context instead of burning tokens on monolithic 3,000-line files.

---

## 4. Inside the Production LLM Pipeline (`HealthCoachService`)

Most "AI Coach" features dump raw JSON into a prompt and pray the language model does arithmetic correctly. Petao runs on **consumer-grade local hardware (12 GB VRAM via LM Studio)** where small quantized models (`9B–26B`) *will* hallucinate numbers, leak `<think>` tags, or loop on repetitive prose unless constrained by deterministic code.

```mermaid
flowchart LR
  Data["SQLite WAL<br/>(90-day DayFeatureMap)"] --> Inv["1. Investigator Loop<br/>(12 typed read tools)"]
  Inv --> San["2. Note Sanitizer<br/>(strips &lt;think&gt; &amp; stray JSON)"]
  San --> Synth["3. Structured Synthesis<br/>(JSON Schema output)"]
  Synth --> Ver["4. Deterministic Verifier<br/>(numberCheck + evidenceRefs<br/>+ 5-gram loop detector)"]
  Ver -->|"pass"| Out["Verified Report<br/>(SSE + Persistent Cache)"]
  Ver -->|"issues found"| Rep["5. Surgical Repair Pass<br/>(targeted error feedback)"]
  Rep --> Ver
```

Key architectural decisions in `src/server/services/health-coach/`:
- **Investigator Toolbox (12 typed tools in `tools/definitions.ts`)**: instead of stuffing 90 days of raw rows into every prompt, the agent inspects the digest and pulls deeper slices on demand: `query_conditioned_split`, `query_partial_correlation`, `inspect_interaction_matrix`, `inspect_exercise_deep`, `inspect_muscle_volume_recovery`, `inspect_day_timeline`, `search_similar_episodes`, `test_hypothesis_rule`, `inspect_climbing_sessions`, `inspect_daily_checkins`, `inspect_music_physiology`, and `inspect_cardio_and_gps_sessions`.
- **Reasoning-Trace Sanitization (`sanitizeInvestigatorNote` in `investigator.ts`)**: strips `<think>...</think>` reasoning blocks, stray fenced code blocks, and malformed draft JSON before feeding notes into synthesis — preventing schema pollution in smaller reasoning models.
- **Multi-Layer Output Verification (`verifyCoachOutputV2` in `verifier.ts`)**:
  1. `numberCheck` (`validate.ts`): extracts numeric claims from the generated prose and verifies them directly against the real grounding dataset.
  2. **Citation verification**: validates every cited `evidenceRef` ID against the session's collected evidence catalog (`verifiedRefsCount` vs `invalidEvidenceRefs`).
  3. **Prose degeneration guard (`detectProseDegenerationIssues`)**: catches repeated 5-gram loops, cloned bullet tails across sections, literal `/n` artifacts, dangling trailing connectors, and runaway field lengths.
- **Single-Pass Surgical Repair**: when verification flags issues, the coach sends *only the exact failing numbers, invalid IDs, or prose defects* back to the model for targeted repair rather than regenerating blindly.
- **Statistical Discovery (`scientist.ts` + `playbook-store.ts`)**: newly discovered lifestyle/training hypotheses enter observation mode first, require `AR(1)`-adjusted effective sample size (`nEff`), Benjamini-Hochberg FDR control (`q = 0.15`), and walk-forward validation before promotion.
- **Interactive Priority Queue (`llm-queue.ts`)**: prevents background cron reports from starving live user chat on a single local GPU (`interactive > background`).

See **[`docs/EVALS_AND_BENCHMARKS.md`](EVALS_AND_BENCHMARKS.md)** for live multi-model benchmark results and Monte Carlo null-hypothesis calibration.

---

## 5. Five Real Agent Failure Modes — and the Harness Gates That Closed Them

This is where real-world experience with coding agents shows up. Every gate below was created **after** an agent or local LLM actually broke something in practice:

### Failure Mode 1: Local LLMs Inventing Numbers & Leaking `<think>` Traces
- **What broke**: Smaller quantized models occasionally rounded metrics into nonexistent numbers, invented plausible-looking evidence IDs, emitted `/n/n` artifacts, or leaked partial `<think>` JSON into user-visible summaries.
- **The deterministic gate**: `verifyCoachOutputV2` + `numberCheck` + `sanitizeInvestigatorNote` + surgical repair loop (`src/server/services/health-coach/verifier.ts`, `investigator.ts`), continuously evaluated via `npm run coach:bench` against a synthetic database with known `48–72 h` outcomes.

### Failure Mode 2: Agents Writing Naive Statistical Tests on Autocorrelated Telemetry
- **What broke**: Asked to find correlations between habits, sleep, HRV, and performance, agents naturally reach for textbook Pearson/Spearman tests that assume independent samples. Wearable time series are strongly autocorrelated — producing a flood of false positives.
- **The deterministic gate**: Enforced `AR(1)` effective sample size adjustment (`nEff`), Benjamini-Hochberg FDR (`q = 0.15`), permutation/Mann-Whitney tests, Theil-Sen slopes, and built **Time-Machine** (`scripts/time-machine.ts`) with Monte Carlo null-hypothesis suites (`MC1..MC3`, Wilson 95% CIs) verifying that pure noise stays controlled.

### Failure Mode 3: Silent Untranslated Strings During Rapid UI Iteration
- **What broke**: With 2,457 translation keys and dozens of UI PRs per week, agents would occasionally hardcode a Spanish label, placeholder, or tooltip directly inside a TSX file.
- **The deterministic gate**: A TypeScript AST static analyzer (`tests/i18n-no-hardcoded-es.test.ts`) parses JSX text, attributes (`aria-label`, `placeholder`, `title`, `label`, etc.), and UI object properties across `src/client/`, failing CI on any hardcoded Spanish string alongside strict 1:1 key parity (`tests/i18n-parity.test.ts`).

### Failure Mode 4: Timezone & ISO-Year Rollover Bugs (`2026-W53 → 2027`, PR #317)
- **What broke**: When the clock rolled into `2027-01-01`, four date-sensitive tests broke and year-boundary streaks / Wrapped aggregation required strict ISO week 53 handling. Raw UTC `.toISOString().slice(0, 10)` slices also cause midnight sleep/workout misattribution in `Europe/Madrid`.
- **The deterministic gate**: Banned raw UTC date slicing in favor of `src/server/utils/time.ts`, pinned deterministic clocks in date-sensitive unit tests (PR `#317`), and added `A8_messy_real_world` (2 DST transitions + `2026-W53 → 2027` rollover + travel gaps) to Time-Machine.

### Failure Mode 5: Mobile Offline PWA ↔ Wear OS Sync Races & Draft Resurrection
- **What broke**: Concurrent edits on phone and watch — especially offline in a basement gym — can resurrect deleted sets/blocks or overwrite newer state if sync relies on naive whole-document replacement.
- **The deterministic gate**: Switched to item-level `uid` merging with atomic tombstones (`structureUpdatedAtMs` + `deletedItemUids`), verified by a **cross-stack golden contract file** (`wear/app/src/test/resources/golden-live-workout-contract.json`: **20 merge vectors, 15 pure vectors, 6 HTTP response fixtures**) executed identically by **Vitest (TypeScript)** and **JUnit (Kotlin)** in CI.

---

## 6. Practical Takeaways for Teams Adopting Agentic Engineering

1. **Speed without verification gates just multiplies bugs faster.** Invest in AST guards, golden contracts, property/soak tests, and simulation harnesses early — they are force multipliers for every subsequent agent run.
2. **Treat `AGENTS.md` and `docs/CONTEXT.md` as executable architecture.** Every recurring agent mistake should become either a test that fails CI or a crisp rule in the context map — never just a repeated chat correction.
3. **Never confuse "LLM generated text" with "system verified facts."** Especially on local `9B–26B` models, move arithmetic, citation validation, and loop detection into deterministic TypeScript code, and reserve the LLM for synthesis, nuance, and tool-guided investigation.
4. **Always build an evaluation harness on zero-PII synthetic data.** Combining `sim:time-machine` with `coach:bench` lets you compare models, test context-pruning strategies (`digest` vs `full`), and publish reproducible evidence without ever touching real user health logs.
