# Changelog

All notable changes to **Petao** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Full bilingual release notes (user-facing + technical breakdown) are also published on [GitHub Releases](https://github.com/Stoetecc/petao/releases).

---

## [Unreleased]

---

## [1.5.2] — 2027-01-01

### Added
- **Wrapped 2.0**: redesigned annual athletic summary with interactive radar tooltips, annual perceived energy & stress calendar, motor-pattern real-set breakdown, time equivalences, and PNG studio export.
- **Live training UX**: 1-tap smart exercise substitution, quick warmup set generator, and auto-regulated deload session mode protecting PRs and longitudinal trends.
- **Data & portability**: GPX/TCX route importer, full export v2, and SQLite backup restore flow.
- **Full ES/EN i18n parity**: 100% Spanish/English parity extended across backend messages, analytics, AI Coach, `ntfy` notifications, PWA, and Wear OS.
- **Community & repository hygiene**: `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, GitHub issue/PR templates, Dependabot configuration, and README status badges.

### Improved
- Raspberry Pi `512 MB` memory footprint optimization and compact live climbing session layout with cold offline survival on mobile.
- Post-workout AI debrief richness, persisted evidence chips in Coach chat, and isolated `coach:bench` runs.
- Unified unilateral volume calculation, ACWR banner consistency, RIR trend weighting, and Wear OS back navigation, 2-tap confirmations, and rest countdown reliability.

---

## [1.5.1] — 2026-12-30

### Added
- **Time-Machine (`npm run sim:time-machine`)**: longitudinal physiological simulation harness (8 archetypes + Monte Carlo false-positive calibration and causal non-clairvoyance checks).
- **Cross-stack contract & CI gates**: TS ↔ Kotlin live-sync contract suite (35 golden vectors), SQLite schema/migration parity & WAL stress tests, Wear OS Gradle build gate, Docker smoke test, and Playwright offline/PWA/CSP E2E suite.

### Changed
- **Unified traffic-light readiness** (`evaluateUnifiedTrafficLight`) across Health, Train, and AI Coach with 90-day autonomic drift detection and continuous exponential muscle freshness decay (`muscle-freshness.ts`).
- **Caloric uncertainty & body trends**: energy balance computed over 28 complete days via robust Theil-Sen regression, displaying intake as a realistic range rather than a false-precision wearable figure.
- **Playbook discovery**: newly discovered behavioral rules enter in observation state for explicit user activation instead of auto-activating.
- **Statistical rigor**: `AR(1)` effective sample size adjustment (`nEff`) and Benjamini-Hochberg FDR (`q = 0.15`) across Scientist, correlations, and volume curves.

### Fixed
- Repeatable exercises in separate blocks and atomic tombstones (`uid` + `structureUpdatedAtMs` + `deletedItemUids`) for bidirectional mobile ↔ Wear OS sync (`1.5.1`, `versionCode = 5`), with adaptive polling (`6–8 s` active / `24 s` idle).
- Pre-workout recommendations respecting severe soreness, true top working sets (ignoring deload/light sets and equipment mismatches), and unilateral dumbbell weights.
- Coach anti-loop protection in synthesis/SSE streaming, coherent mid-day report regeneration without closing the day, and ISO week 53 / `2026 → 2027` year rollover for streaks and Wrapped.

---

## [1.5.0] — 2026-12-29

### Added
- **Internal behavior guide**: [`docs/COMO_FUNCIONA_PETAO.md`](docs/COMO_FUNCIONA_PETAO.md) aligned 1:1 with code formulas, thresholds, and glossary tooltips.
- **Afternoon pre-workout detection**: signals and partial correlations tracking late-day stimulant impact on sleep onset and recovery.
- **Deterministic 3-year soak & property/fuzz testing** for analytics and telemetry parsers, plus Kotlin unit test suite for Wear OS (`1.5.0`).

### Changed
- Modularized 6 large server modules and 2 UI pages below 675 lines for maintainability.
- Hardened AI Coach editorial cadence, numeric verification (`numberCheck`), tool-calling, scheduler mutex, digest noise pruning, and optimistic rating rollback.
- Improved mobile modals (`dvh` + `safe-area-inset-*`), shared 1 Hz workout clock, global `:focus-visible` styling, and Wear OS single-flight sync with accurate weight/rep steppers.

### Fixed
- `SpO₂` parity in daily Readiness across all screens and decoupled `ACWR`.
- `NaN`/DST edge cases and `O(N²)` bottlenecks in large TCX/GPX files and analytics.
- Protected saved Wrapped AI cards when local LLM is offline/busy (`503`), plus improved cardio Best Efforts and bilingual Canvas poster export.

---

## [1.4.1] — 2026-12-28

### Fixed
- **Offline gym reliability**: persisted sync metadata and `clientRequestId` merge on reload, `apiCacheGeneration` guard against stale SWR overwrites, latest-snapshot-wins IndexedDB serialization, frozen elapsed clock in offline queue, and Screen Wake Lock leak fix.
- **Live session mobile UX**: sticky elapsed/rest timer bar below header, safe cancel when dismissing unfinished-sets dialog, and preserved `perceivedDifficulty` when editing climbing sessions.
- **Backend concurrency & security**: interactive-over-background priority in `sharedLlmQueue`, `TOCTOU` race elimination in auth setup/login, concurrent Google Health OAuth refresh deduplication, Hevy template/mapping preservation on key test, last-hop `X-Forwarded-For` rate limiting, and `TZ`-aware CSV exports and `ntfy` tests.
- **Analytics Engine 2.0**: independent `hrvDeltaPts` / `rhrDeltaPts`, `SpO₂ < 94%` veto and `respiratoryZ >= 1.8` signal, 30-day baseline leakage removal, unbiased Benjamini-Hochberg FDR, and shared 90-day `DayFeatureMap` (4× faster `/api/health-coach/analytics`).

[Unreleased]: https://github.com/Stoetecc/petao/compare/v1.5.2...HEAD
[1.5.2]: https://github.com/Stoetecc/petao/compare/v1.5.1...v1.5.2
[1.5.1]: https://github.com/Stoetecc/petao/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/Stoetecc/petao/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/Stoetecc/petao/releases/tag/v1.4.1
