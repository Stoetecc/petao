# Evaluations & Benchmarks — Petao Analytical Engine 2.0 & Local-LLM Coach

> **Reproducible, zero-PII evaluation report.** All LLM runs and physiological simulations below were executed exclusively against synthetic athlete databases generated deterministically by `scripts/time-machine.ts` — zero real user health logs were used.

---

## 1. Zero-PII Evaluation Methodology

Most self-hosted AI apps evaluate prompts subjectively by reading a few anecdotes. Petao pairs **two independent deterministic harnesses**:

1. **Longitudinal Synthetic Athlete (`npm run sim:time-machine -- --seed-demo-db`)**: simulates 140 days of workouts (strength + indoor climbing + cardio), sleep stages, HRV, resting HR, discomfort check-ins, and latent fatigue/fitness state using a seeded PRNG (digest `1b9d4934575d`).
2. **Outcome-Anchored LLM Benchmark (`npm run coach:bench`)**: selects distinct historical archetypes (`autonomic_drop`, `high_load_acwr`, `climbing_or_discomfort`, `peak_performance`) and attaches the **known future 48–72 h physiological outcome** (`PostCaseOutcome48To72hDTO` in `src/server/services/health-coach/bench-cases.ts`). Every generated report is then audited deterministically by `verifyCoachOutputV2` (`numberCheck`, `evidenceRefs` existence, 5-gram loop detection, and surgical repair tracking).

---

## 2. Agentic Coach Benchmark on Consumer 12 GB VRAM (`investigator-v2`)

**Inference environment**: dedicated local inference node — NVIDIA RTX 3060 (**12 GB VRAM**) running LM Studio OpenAI-compatible `/v1` server (`locale: 'en'`, `strategy: investigator-v2`).

### 2.1 Local-GPU Inference Capacity (`12 GB VRAM` Budget)

`LmStudioModelManager` (`src/server/services/lmstudio-model-manager.ts`) standardizes loaded context length to **`LM_STUDIO_STANDARD_CONTEXT = 32,768`** tokens to accommodate full multi-turn investigation traces alongside embedding retrieval (`text-embedding-nomic-embed-text-v1.5`, `Q4_K_M`, `2,048` ctx). Testing three candidate local models on the same 12 GB GPU revealed a sharp memory-cliff behavior:

| Model | Quantization | Loaded Context | Fit in 12 GB VRAM (co-resident) | Case 1 Result | Practical Finding |
|---|---|---:|---|---|---|
| **`google/gemma-4-12b-qat`** | `Q4_0` | `32,768` | **Yes** | **Completed** (`171–269 s/run`, **4/4** suite done) | Best accuracy/latency balance; reliable structured JSON + tool calling |
| `google/gemma-4-26b-a4b-qat` (MoE) | `Q4_0` | `32,768` | **No** (weights + KV spill) | Timed out (`>750 s` / `12.5 min`) | MoE activates ~4B params for *compute*, but **all 26B expert weights must reside in memory**, triggering PCIe/system-RAM offload |
| `qwen/qwen3.5-9b` | `Q6_K` | `32,768` | **No** (co-resident 32k spill) | Timed out (`>360 s` / `6 min`) | At `Q6_K` + `32k` KV cache alongside pre-loaded 32k models, total memory spilled past 12 GB into host RAM |

> **Key systems takeaway:** On a single 12 GB card, *total resident parameter + KV-cache footprint* dominates end-to-end agent latency far more than active-parameter FLOPs. Keep a single quantized dense model (`12B Q4_0`) warm alongside the tiny embedding model.

### 2.2 Four-Archetype Grounding & Verification Suite (`google/gemma-4-12b-qat`, `digest` mode)

| Run | Date | Archetype | Ground-Truth 48–72 h Outcome | Status | `numberCheck` | Verified Refs (Invalid) | Surgical Repair | Investigator (s / pTok / cTok) | Synthesis (s / pTok / cTok) | Repair (s / pTok / cTok) | Total (s) |
|---:|---|---|---|---|---:|---:|:---:|---|---|---|---:|
| `#4` | `2026-09-11` | `autonomic_drop` | `recovered_or_progressed` (`Ready` 50→66, ΔHRV +5.3 ms) | `done` | **21/21** | 8 (0) | No | 78.3s / 10,612 / 2,767 | 103.1s / 8,900 / 3,671 | — | **181.4 s** |
| `#5` | `2026-11-16` | `high_load_acwr` | `sustained_strain` (`Ready` 69→54.5, ΔHRV -6.1 ms) | `done` | **25/25** | 9 (0) | No | 70.4s / 10,676 / 2,452 | 101.2s / 8,951 / 3,542 | — | **171.6 s** |
| `#6` | `2026-10-06` | `climbing_or_discomfort` | `sustained_strain` (`Ready` 69→60, ΔHRV -6.9 ms) | `done` | **16/16** | 6 (0) | No | 76.3s / 9,352 / 2,740 | 125.0s / 7,934 / 712 | — | **201.3 s** |
| `#7` | `2026-08-19` | `peak_performance` | `recovered_or_progressed` (`Ready` 76→75.5, ΔHRV +7.4 ms) | `done` | **21/21** | 12 (0) | **Yes** | 63.0s / 10,693 / 2,166 | 111.3s / 8,997 / 3,910 | 94.9s / 10,457 / 3,573 | **269.1 s** |
| **Total / Avg** | — | **4 archetypes** | — | **4/4** | **83/83 (100%)** | **35 (0)** | **1/4 (25%)** | 72.0s avg | 110.2s avg | 94.9s (when triggered) | **205.9 s avg** |

*(Across all **6 completed** `google/gemma-4-12b-qat` runs including the `full` vs `digest` ablation below: **129/129 (`100%`)** `numberCheck` accuracy, **51 verified citations**, **0 invalid citations** in final outputs, and **0 critic issues**.)*

**Nuanced observation on positive-control metric (`ControlOk = 0/1` on `#7 peak_performance`):**
In `coach:bench`, `ControlOk` checks whether `alertas.length === 0` during a `peak_performance` day. Even though the model correctly recognized healthy autonomic readiness (`76`, ACWR `1.02`) without fabricating a fatigue alarm, it emitted three legitimate domain alerts grounded in real DB state: 7-session plateaus in Pull-ups / Face Pulls / Bicep Curls, missing climbing-antagonist volume, and `0` logged daily steps. This highlights why eval rubrics should separate **autonomic/fatigue false alarms** from **programming/volume gaps**.

### 2.3 Live Surgical Repair Trace (`Run #7`, `2026-08-19`)

In Run `#7`, the quantized 12B model hallucinated a plausible-sounding citation ID (`"activity"`) during synthesis. The deterministic verifier intercepted it before the user saw it and triggered a targeted single-pass repair:

```json
{"round":7,"type":"synthesis","ms":111299,"tokens":12907}
{"round":8,"type":"verification","summary":"IDs de evidencia inexistentes: activity. Usa únicamente IDs válidos del catálogo o de las herramientas."}
{"round":9,"type":"repair","summary":"Reparación verificada OK","ms":94876,"tokens":14030}
```

Resulting verified output: `passed: true`, **`21/21` numbers matched**, **`12` valid evidence refs**, **`0` invalid refs**.

### 2.4 Context Engineering Ablation: `digest` vs `full` (`2026-09-11`, `autonomic_drop`)

Paired runs on the exact same synthetic date comparing a compact `digest` + tool-call investigation against dumping the `full` dataset upfront:

| Mode | Run | `tool_call`s | `numberCheck` | Verified Refs (Invalid) | Investigator (s / pTok / cTok) | Synthesis (s / pTok / cTok) | Total Tokens | Total Time |
|---|---:|---:|---:|---:|---|---|---:|---:|
| `full` | `#1` | 0 | **25/25** | 6 (0) | 101.2s / 9,712 / 3,546 | 128.6s / 8,284 / 813 | 22,355 | 229.8 s |
| **`digest`** | `#2` | **1** | **21/21** | **10 (0)** | **70.9s** / 22,319* / 2,420 | **100.2s** / 10,003 / 3,459 | 38,201* | **171.1 s (-25.5%)** |

*\*Cumulative `promptTokens` is higher in `digest` because the investigator completed 2 LLM turns (initial digest + tool result); however, KV-cache prefix reuse made the run **25.5% faster** end-to-end (`171.1 s` vs `229.8 s`) and produced **67% more verified citations** (`10` vs `6`) with zero invalid refs.*

---

## 3. Analytical Engine 2.0 — Time-Machine & Monte Carlo Calibration

Executed via `npm run sim:time-machine` (standard mode, deterministic PRNG, frozen physiological constants).

### 3.1 Longitudinal Scenarios (`A1..A8`)

| Scenario | Days | Runtime | DTO Hygiene | Causal Non-Clairvoyance | SHA-256 Digest |
|---|---:|---:|---|---|---|
| `A1_silent_overreaching` | 70 | 3,756 ms | OK (0) | OK (2/2) | `54fe22118bba` |
| `A2_twin_compliant` | 120 | 13,975 ms | OK (0) | OK (3/3) | `c4840e8a8fa4` |
| `A2_twin_stubborn` | 120 | 7,744 ms | OK (0) | OK (3/3) | `84d7ae306aec` |
| `A3_illness_and_return` | 84 | 6,534 ms | OK (0) | OK (3/3) | `63dd5ab889ab` |
| `A4_recomp_and_true_plateau` | 135 | 8,518 ms | OK (0) | OK (3/3) | `4c2264746e50` |
| `A5_causal_habit_saboteur` | 150 | 10,836 ms | OK (0) | OK (2/2) | `1c8ebaf5f679` |
| `A6_hybrid_climber` | 140 | 8,168 ms | OK (0) | OK (2/2) | `4a790fa9044b` |
| `A7_dose_response_wave` | 168 | 10,002 ms | OK (0) | OK (2/2) | `c80c0805e0bc` |
| `A8_messy_real_world` | 182 | 22,736 ms | OK (0) | OK (3/3) | `cc8c5eff0362` |

**Key longitudinal highlights:**
- **`A1` Silent Overreaching**: detected **7 days** after the intense block began (day 28).
- **`A2` Digital Twins (closed-loop vs stubborn)**: identical latent athlete diverged to **90.94 kg** Bench 1RM (compliant) vs **67.42 kg** (stubborn).
- **`A3` Post-Illness Re-entry (`-7.5% × 2 sessions`)**: **0** false `retroceso` (regression) flags during the 10-day return window.
- **`A5` Causal Habit Saboteur (`Scientist`)**: discovered the exact planted ground-truth mechanisms (late caffeine → shifted bedtime & shorter sleep; alcohol → reduced deep sleep, higher resting HR, lower HRV) and safely placed all 7 candidate rules in **`observing`** state pending explicit user activation.
- **`A8` Messy Real World (`2026-W53 → 2027` + 2 DST transitions + travel gaps)**: 52 workouts processed cleanly without NaN/crash regressions, best weekly streak = **1 week**.

### 3.2 Monte Carlo Null-Hypothesis Calibration (Wilson 95% CI)

| Suite | Trials | Runtime | Empirical Rate | Wilson 95% CI | Notes |
|---|---:|---:|---:|---|---|
| **`MC1_scientist_null_fdr`** | 30 | 2,681 ms | **0.0%** (0/30) | `[0.0%, 11.4%]` | 0 false tags confirmed (0 discovered) across 30 pure-noise null athletes |
| **`MC2_plateau_water_masking_fpr`** | 25 | 2,154 ms | **0.0%** (0/25) | `[0.0%, 13.3%]` | Day-level FPR (d21..d89): **0 / 1,725** days falsely flagged during water-masked deficit |
| **`MC3_volume_curve_flat_fpr`** | 20 | 17 ms | **10.0%** (2/20) | `[2.8%, 30.1%]` | **Open finding:** 2/20 null athletes showed a spurious `sweetSpot` on flat volume curves |

### 3.3 Transparent Open Limitations Surfaced by the Harness
Real evaluation harnesses are valuable precisely when they show what is **not** solved yet:
1. **`MC3_volume_curve_flat_fpr` (10.0%, 2/20)**: flat-response curves occasionally fit a spurious optimal volume band (`sweetSpot`) under noise; tightening minimum sample/R² thresholds is tracked as future calibration work.
2. **`A4` True Plateau Sensitivity**: `0` false plateau days during water retention (d0..d74), **but** the true post-day-75 plateau did not cross the alert threshold inside the 135-day simulation window — confirming the current detector favors low false-positive rate over fast sensitivity.
3. **`A7` Dose-Response Wave (`chest`)**: after 24 weeks the `chest` curve remained `sin_datos` due to strict minimum-progression requirements across wave phases.

---

## 4. Reproduce Locally

```bash
# 1. Run full longitudinal & Monte Carlo scorecard (no GPU needed)
npm run sim:time-machine -- --out time-machine-scorecard.md

# 2. Seed a clean 100% synthetic athlete SQLite DB
npm run sim:time-machine -- --seed-demo-db ./tmp-demo.db

# 3. Benchmark any OpenAI-compatible local or cloud /v1 model
npm run coach:bench -- \
  --db ./tmp-demo.db \
  --period day \
  --auto-cases 4 \
  --scope overview \
  --input-mode digest \
  --strategies investigator-v2 \
  --models all=google/gemma-4-12b-qat \
  --llm-url http://localhost:1234/v1 \
  --out bench-results.md
```
