import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../src/server/config.js';
import { createDatabase } from '../src/server/db/index.js';
import { SettingsService } from '../src/server/services/settings.js';
import { HealthCoachService } from '../src/server/services/health-coach/service.js';
import { TrazaMusicService } from '../src/server/services/traza-music.js';
import type { CoachModelsConfig } from '../src/server/services/health-coach/strategies.js';
import {
  loadOutcomeForPeriodEnd,
  selectHistoricalBenchCases,
  type HistoricalBenchCaseDTO,
  type PostCaseOutcome48To72hDTO,
} from '../src/server/services/health-coach/bench-cases.js';
import type { CoachPeriod, CoachRunDetailDTO, CoachScope } from '../src/shared/types.js';
import { getPeriodRange } from '../src/server/services/analytics/health-features.js';
import { shiftDateIso } from '../src/server/utils/time.js';

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        out[key] = next;
        i += 1;
      } else {
        out[key] = 'true';
      }
    }
  }
  return out;
}

function enumeratePeriodStarts(period: CoachPeriod, fromIso: string, toIso: string): string[] {
  const out: string[] = [];
  let cur = fromIso;
  while (cur <= toIso) {
    out.push(cur);
    if (period === 'day') {
      cur = shiftDateIso(cur, 1);
    } else if (period === 'week') {
      cur = shiftDateIso(cur, 7);
    } else {
      const [y, m] = cur.split('-').map(Number);
      const nextY = m! === 12 ? y! + 1 : y!;
      const nextM = m! === 12 ? 1 : m! + 1;
      cur = `${String(nextY).padStart(4, '0')}-${String(nextM).padStart(2, '0')}-01`;
    }
  }
  return out;
}

function parseModelOverrides(raw?: string): Partial<CoachModelsConfig> {
  if (!raw) return {};
  const overrides: Partial<CoachModelsConfig> = {};
  for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [role, model] = part.split('=').map((s) => s.trim());
    if (!model) {
      overrides.specialist = role;
      overrides.synth = role;
      overrides.critic = role;
    } else if (role === 'specialist' || role === 'synth' || role === 'critic') {
      overrides[role] = model;
    } else if (role === 'all') {
      overrides.specialist = model;
      overrides.synth = model;
      overrides.critic = model;
    }
  }
  return overrides;
}

function formatOutcomeLine(outcome: PostCaseOutcome48To72hDTO): string {
  const rAvg = outcome.readiness48To72hAvg != null ? `${outcome.readiness48To72hAvg}` : '—';
  const rDelta =
    outcome.readinessDelta != null
      ? `${outcome.readinessDelta >= 0 ? '+' : ''}${outcome.readinessDelta}`
      : '—';
  const hDelta =
    outcome.hrvDeltaMs != null
      ? `${outcome.hrvDeltaMs >= 0 ? '+' : ''}${outcome.hrvDeltaMs}ms`
      : '—';
  return `${outcome.outcomeKind} | Ready48-72h=${rAvg} (${rDelta}) | ΔHRV=${hDelta} | ses=${outcome.workoutsIn72h} RIR=${outcome.avgRirIn72h ?? '—'} PRs=${outcome.prsIn72h}`;
}

function formatBaselineLine(b: HistoricalBenchCaseDTO['baseline']): string {
  return `Ready=${b.readinessScore ?? '—'} HRV=${b.hrvMs ?? '—'} Sueño=${b.sleepMinutes ?? '—'}m Carga=${b.trainingLoad ?? '—'} ACWR=${b.acwr ?? '—'}`;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const dbPath = path.resolve(args.db ?? './data/petao.db');
  const period = (args.period ?? 'week') as CoachPeriod;
  if (!['day', 'week', 'month'].includes(period)) {
    throw new Error(`--period inválido: ${period} (usa day|week|month)`);
  }
  const scope = (args.scope ?? 'overview') as CoachScope;
  const rawInputMode = args['input-mode'] ?? 'digest';
  const inputModes: Array<'digest' | 'full'> =
    rawInputMode === 'both'
      ? ['full', 'digest']
      : rawInputMode === 'full'
        ? ['full']
        : ['digest'];

  const autoCasesRaw = args['auto-cases'];
  const useAutoCases = Boolean(autoCasesRaw);
  const autoCasesCount =
    autoCasesRaw && autoCasesRaw !== 'true'
      ? Math.max(1, Math.min(10, Number(autoCasesRaw) || 4))
      : 4;

  const fromIso = args.from;
  const toIso = args.to ?? fromIso;
  if (!useAutoCases && (!fromIso || !toIso)) {
    console.error(
      'Uso: npm run coach:bench -- --db ./data/petao.db --period day (--auto-cases [4] | --from 2026-10-05 --to 2026-11-02) [--scope overview] [--input-mode digest] [--strategies investigator-v2] [--models synth=google/gemma-4-12b-qat] [--llm-url http://<lm-studio-host>:1234/v1] [--out bench.md]'
    );
    process.exit(1);
  }

  const strategies = (args.strategies ?? 'investigator-v2')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const modelOverrides = parseModelOverrides(args.models);

  const config = loadConfig({
    dbPath,
    ...(args['llm-url'] ? { initialLlmBaseUrl: args['llm-url'] } : {}),
  });
  const dbCtx = createDatabase(config.dbPath);

  try {
    const settings = new SettingsService(dbCtx.db, config);
    const trazaMusic = new TrazaMusicService(dbCtx.sqlite, settings);
    const coach = new HealthCoachService(
      dbCtx.db,
      dbCtx.sqlite,
      settings,
      config.timeZone,
      fetch,
      undefined,
      trazaMusic
    );
    const sleepGoalMinutes = settings.getInternal().coachGoalSleepMinutes;

    const selectedCases: HistoricalBenchCaseDTO[] = useAutoCases
      ? selectHistoricalBenchCases({
          sqlite: dbCtx.sqlite,
          timeZone: config.timeZone,
          sleepGoalMinutes,
          period,
          maxCases: autoCasesCount,
        })
      : enumeratePeriodStarts(period, fromIso!, toIso!).map((startIso) => {
          const range = getPeriodRange(period, startIso);
          const { baselineDay, outcome48To72h } = loadOutcomeForPeriodEnd({
            sqlite: dbCtx.sqlite,
            timeZone: config.timeZone,
            sleepGoalMinutes,
            rangeEndIso: range.rangeEnd,
          });
          return {
            period,
            rangeStart: range.rangeStart,
            rangeEnd: range.rangeEnd,
            archetype: 'high_density',
            label: 'Rango manual',
            baseline: {
              readinessScore: baselineDay?.readinessScore ?? null,
              hrvMs: baselineDay?.hrvMs ?? null,
              sleepMinutes: baselineDay?.sleepMinutes ?? null,
              trainingLoad: baselineDay?.trainingLoad ?? null,
              acwr: baselineDay?.acwr ?? null,
              maxDiscomfortSeverity: baselineDay?.maxDiscomfortSeverity ?? null,
              workoutPrCount: baselineDay?.workoutPrCount ?? 0,
            },
            outcome48To72h,
          };
        });

    if (selectedCases.length === 0) {
      throw new Error('No se encontraron casos históricos elegibles con seguimiento de 48–72 h.');
    }

    const results: Array<{
      mode: 'digest' | 'full';
      benchCase: HistoricalBenchCaseDTO;
      run: CoachRunDetailDTO;
    }> = [];

    console.log(
      `[coach:bench] DB=${dbPath} | period=${period} | scope=${scope} | modes=${inputModes.join(',')} | ${selectedCases.length} casos (${useAutoCases ? 'auto' : 'manual'}) | strategies=${strategies.join(', ')}`
    );

    for (const benchCase of selectedCases) {
      console.log(
        `  • Caso ${benchCase.rangeStart} (${benchCase.archetype}: ${benchCase.label}) | Basal: ${formatBaselineLine(benchCase.baseline)}`
      );
      console.log(`    Desenlace real 48–72h: ${formatOutcomeLine(benchCase.outcome48To72h)}`);

      for (const mode of inputModes) {
        for (const strategy of strategies) {
          process.stdout.write(
            `    → ${period} ${benchCase.rangeStart} [${scope}/${mode}/${strategy}] ... `
          );
          const run = await coach.generate(period, benchCase.rangeStart, {
            scope,
            inputMode: mode,
            strategy,
            models: modelOverrides,
            ...(args['llm-url'] ? { llmBaseUrl: args['llm-url'] } : {}),
            force: true,
            isPrimary: false,
          });
          results.push({ mode, benchCase, run });
          const nc = run.metrics?.numberCheck;
          const ver = run.verification;
          const toolCalls = (run.trace ?? []).filter((t) => t.type === 'tool_call').length;
          const promptTok = run.steps.reduce((a, s) => a + (s.promptTokens ?? 0), 0);
          console.log(
            `${run.status} | refs=${ver?.verifiedRefsCount ?? 0} inv=${ver?.invalidEvidenceRefs.length ?? 0} | tools=${toolCalls} rep=${ver?.repaired ? 'sí' : 'no'} | num=${nc ? `${nc.matched}/${nc.total}` : '-'} | ${run.metrics ? (run.metrics.totalMs / 1000).toFixed(1) : '-'}s | pTok=${promptTok} | totTok=${run.metrics?.totalTokens ?? '-'}`
          );
        }
      }
    }

    console.log('\n=== Resumen por modo y estrategia ===');
    console.log('Modo/Estrategia | OK | NumMatch | CritIssues | ControlOk | AvgSec | AvgPromptTok | AvgTotalTok');
    for (const mode of inputModes) {
      for (const strategy of strategies) {
        const subset = results.filter((r) => r.mode === mode && r.run.strategy === strategy);
        const ok = subset.filter((r) => r.run.status === 'done');
        const matched = ok.reduce((a, r) => a + (r.run.metrics?.numberCheck.matched ?? 0), 0);
        const total = ok.reduce((a, r) => a + (r.run.metrics?.numberCheck.total ?? 0), 0);
        const crit = ok.reduce((a, r) => a + (r.run.metrics?.criticIssues ?? 0), 0);
        const controls = ok.filter(
          (r) =>
            r.benchCase.archetype === 'peak_performance' &&
            r.benchCase.outcome48To72h.outcomeKind === 'recovered_or_progressed'
        );
        const controlOk = controls.filter(
          (r) => (r.run.output?.alertas.length ?? 0) === 0
        ).length;
        const avgSec =
          ok.length > 0
            ? (ok.reduce((a, r) => a + (r.run.metrics?.totalMs ?? 0), 0) / ok.length / 1000).toFixed(1)
            : '-';
        const avgPTok =
          ok.length > 0
            ? Math.round(
                ok.reduce(
                  (a, r) => a + r.run.steps.reduce((sa, s) => sa + (s.promptTokens ?? 0), 0),
                  0
                ) / ok.length
              )
            : '-';
        const avgTok =
          ok.length > 0
            ? Math.round(ok.reduce((a, r) => a + (r.run.metrics?.totalTokens ?? 0), 0) / ok.length)
            : '-';
        console.log(
          `${mode}/${strategy} | ${ok.length}/${subset.length} | ${matched}/${total} | ${crit} | ${controlOk}/${controls.length} | ${avgSec}s | ${avgPTok} | ${avgTok}`
        );
      }
    }

    if (args.out) {
      const lines: string[] = [
        `# Coach Benchmark (${period}: ${useAutoCases ? `auto-cases=${selectedCases.length}` : `${fromIso} → ${toIso}`}, scope=${scope})`,
        '',
        `Modos: ${inputModes.join(', ')} | Estrategias: ${strategies.join(', ')}`,
        '',
      ];
      for (const benchCase of selectedCases) {
        lines.push(
          `## ${period} ${benchCase.rangeStart} — ${benchCase.label} (\`${benchCase.archetype}\`)`,
          '',
          `- **Estado basal:** ${formatBaselineLine(benchCase.baseline)}`,
          `- **Desenlace real 48–72 h:** ${formatOutcomeLine(benchCase.outcome48To72h)}`,
          ''
        );
        const group = results.filter((r) => r.benchCase.rangeStart === benchCase.rangeStart);
        for (const { mode, run: r } of group) {
          const nc = r.metrics?.numberCheck;
          lines.push(
            `### ${mode} · ${r.strategy} (run #${r.id} · ${r.status} · num ${nc ? `${nc.matched}/${nc.total}` : '-'} · crit ${r.metrics?.criticIssues ?? '-'} · ${r.metrics ? (r.metrics.totalMs / 1000).toFixed(1) : '-'}s)`
          );
          if (r.output) {
            lines.push(`**${r.output.titular}**`, '', r.output.resumen, '');
            if (r.output.alertas.length > 0) {
              lines.push('**Alertas:**', ...r.output.alertas.map((a) => `- ${a.texto}`), '');
            }
            if (r.output.sugerencias.length > 0) {
              lines.push(
                '**Sugerencias:**',
                ...r.output.sugerencias.map((s) => `- ${s.texto}`),
                ''
              );
            }
          } else {
            lines.push(`Error: ${r.error ?? 'sin salida'}`, '');
          }
        }
      }
      const outPath = path.resolve(args.out);
      fs.writeFileSync(outPath, lines.join('\n'), 'utf-8');
      console.log(`\nMarkdown exportado en ${outPath}`);
    }
  } finally {
    dbCtx.close();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
