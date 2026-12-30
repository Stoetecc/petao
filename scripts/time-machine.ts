import fs from 'node:fs';
import path from 'node:path';
import { runScenario } from '../tests/time-machine/stepper.js';
import {
  buildA1SilentOverreaching,
  buildA2ClosedLoopTwins,
  buildA3IllnessAndReturn,
} from '../tests/time-machine/scenarios/archetypes-recovery.js';
import {
  buildA4RecompAndTruePlateau,
  buildA5CausalHabitSaboteur,
  buildA6HybridClimber,
  buildA7DoseResponseWave,
  buildA8MessyRealWorld,
} from '../tests/time-machine/scenarios/archetypes-adaptation.js';
import {
  runMc1ScientistNullFdr,
  runMc2PlateauWaterMaskingFpr,
  runMc3VolumeCurveFlatFpr,
} from '../tests/time-machine/monte-carlo.js';
import type { MonteCarloSuiteResult, SimulationTrace } from '../tests/time-machine/types.js';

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

function formatPct(val: number): string {
  return `${(val * 100).toFixed(1)}%`;
}

function renderScorecardMarkdown(params: {
  isDeep: boolean;
  traces: SimulationTrace[];
  mcResults: MonteCarloSuiteResult[];
  a1LatencyDays: number | null;
  a2CompliantBench: number | null;
  a2StubbornBench: number | null;
  a3ReentryRegressions: number;
  a4FalsePlateauDaysBefore75: number;
  a4TruePlateauDetectedAt: number | null;
  a5PlaybookSlugs: string[];
}): string {
  const lines: string[] = [];
  lines.push('# Scorecard — Petao Time-Machine Fisiológico');
  lines.push('');
  lines.push(
    `Modo: **${params.isDeep ? 'DEEP (barrido extendido Monte Carlo)' : 'ESTÁNDAR'}** · Generado con PRNG determinista y constantes congeladas.`
  );
  lines.push('');

  lines.push('## 1. Resumen de Escenarios Longitudinales (`A1..A8`)');
  lines.push('');
  lines.push('| Escenario | Días | Tiempo | Higiene DTO | Causalidad | Digest SHA-256 |');
  lines.push('|---|---:|---:|---|---|---|');
  for (const t of params.traces) {
    const causalOk = t.causalChecks.every((c) => c.passed);
    lines.push(
      `| \`${t.scenarioId}\` | ${t.days.length} | ${t.elapsedMs} ms | ${
        t.hygieneErrors.length === 0 ? 'OK (0)' : `ERROR (${t.hygieneErrors.length})`
      } | ${causalOk ? `OK (${t.causalChecks.length}/${t.causalChecks.length})` : 'FAIL'} | \`${t.digestSha256.slice(0, 12)}\` |`
    );
  }
  lines.push('');

  lines.push('## 2. Calibración Monte Carlo bajo Hipótesis Nula (IC 95% Wilson)');
  lines.push('');
  lines.push('| Suite | Ensayos | Tiempo | Tasa empírica | IC 95% Wilson | Notas |');
  lines.push('|---|---:|---:|---:|---|---|');
  for (const mc of params.mcResults) {
    const m = mc.primaryMetric;
    lines.push(
      `| \`${mc.id}\` | ${mc.trials} | ${mc.elapsedMs} ms | **${formatPct(m.rate)}** (${m.hits}/${m.trials}) | [${formatPct(m.ciLow)}, ${formatPct(m.ciHigh)}] | ${mc.notes} |`
    );
  }
  lines.push('');

  lines.push('## 3. Hallazgos Longitudinales Clave');
  lines.push('');
  lines.push(`- **A1 Overreaching silencioso**: latencia de detección tras el inicio del bloque intenso (día 28) = **${params.a1LatencyDays ?? 'sin alerta'} días**.`);
  lines.push(
    `- **A2 Gemelos (lazo cerrado vs terco)**: Bench 1RM real final → Obediente **${params.a2CompliantBench ?? '—'} kg** vs Terco **${params.a2StubbornBench ?? '—'} kg**.`
  );
  lines.push(
    `- **A3 Reentrada post-enfermedad (-7.5% × 2 sesiones)**: días con ejercicio marcado en \`retroceso\` en los 10 días posteriores al alta = **${params.a3ReentryRegressions}**.`
  );
  lines.push(
    `- **A4 Bifásico agua -> meseta real**: falsos días de meseta durante déficit (d0..d74) = **${params.a4FalsePlateauDaysBefore75}**, meseta real detectada en día = **${params.a4TruePlateauDetectedAt ?? 'no detectada'}**.`
  );
  lines.push(
    `- **A5 Scientist verdad terreno**: reglas en Playbook = ${
      params.a5PlaybookSlugs.length > 0
        ? params.a5PlaybookSlugs.map((s) => `\`${s}\``).join(', ')
        : '*ninguna promocionada*'
    }.`
  );

  const a7 = params.traces.find((t) => t.scenarioId === 'A7_dose_response_wave');
  if (a7) {
    const chest = a7.finalVolumeCurves.find((c) => c.muscleGroup === 'chest');
    lines.push(
      `- **A7 Curvas de volumen (24 sem)**: \`chest\` → estado \`${chest?.status ?? 'sin_datos'}\`, banda óptima \`${
        chest?.sweetSpotMinSets != null ? `${chest.sweetSpotMinSets}-${chest.sweetSpotMaxSets}` : '—'
      }\`.`
    );
  }

  const a8 = params.traces.find((t) => t.scenarioId === 'A8_messy_real_world');
  if (a8?.wrappedCheck) {
    lines.push(
      `- **A8 Frontera 2026-W53 -> 2027 & Wrapped 2026**: ${a8.wrappedCheck.totalWorkouts} entrenos, mejor racha semanal = **${a8.wrappedCheck.bestWeeklyStreak} sem**.`
    );
  }
  lines.push('');

  return lines.join('\n');
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args['seed-demo-db']) {
    const targetPath = path.resolve(args['seed-demo-db']);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
    if (fs.existsSync(`${targetPath}-wal`)) fs.unlinkSync(`${targetPath}-wal`);
    if (fs.existsSync(`${targetPath}-shm`)) fs.unlinkSync(`${targetPath}-shm`);

    const trace = runScenario(buildA6HybridClimber('petao-browser-audit-demo', targetPath));
    console.log(
      `[time-machine] BD demo creada en ${targetPath} (${trace.days.length} días, ${trace.elapsedMs} ms, digest ${trace.digestSha256.slice(0, 12)})`
    );
    return;
  }

  const isDeep = args.deep === 'true';
  const a1 = runScenario(buildA1SilentOverreaching());
  const twins = buildA2ClosedLoopTwins();
  const a2c = runScenario(twins.compliant);
  const a2s = runScenario(twins.stubborn);
  const a3 = runScenario(buildA3IllnessAndReturn());
  const a4 = runScenario(buildA4RecompAndTruePlateau());
  const a5 = runScenario(buildA5CausalHabitSaboteur());
  const a6 = runScenario(buildA6HybridClimber());
  const a7 = runScenario(buildA7DoseResponseWave());
  const a8 = runScenario(buildA8MessyRealWorld());

  const traces = [a1, a2c, a2s, a3, a4, a5, a6, a7, a8];

  const mc1 = runMc1ScientistNullFdr(isDeep ? 100 : 30);
  const mc2 = runMc2PlateauWaterMaskingFpr(isDeep ? 100 : 25);
  const mc3 = runMc3VolumeCurveFlatFpr(isDeep ? 100 : 20);
  const mcResults = [mc1, mc2, mc3];

  const a1Hit = a1.days.find(
    (d) =>
      d.dayIndex >= 28 &&
      (d.trafficLight === 'red' ||
        d.trafficLight === 'amber' ||
        d.assimilationStatus === 'fatiga_acumulada' ||
        d.activeSignalIds.includes('autonomic_drop') ||
        d.activeSignalIds.includes('acwr_spike'))
  );
  const a1LatencyDays = a1Hit ? a1Hit.dayIndex - 28 : null;

  const a3ReentryRegressions = a3.days.filter(
    (d) => d.dayIndex >= 55 && d.dayIndex <= 65 && d.regressionExercises.length > 0
  ).length;

  const a4FalsePlateauDaysBefore75 = a4.days.filter(
    (d) => d.dayIndex >= 21 && d.dayIndex < 75 && d.plateauActive
  ).length;
  const a4TrueHit = a4.days.find((d) => d.dayIndex >= 75 && d.plateauActive);
  const a4TruePlateauDetectedAt = a4TrueHit ? a4TrueHit.dayIndex - 75 : null;

  const md = renderScorecardMarkdown({
    isDeep,
    traces,
    mcResults,
    a1LatencyDays,
    a2CompliantBench: a2c.days.at(-1)?.trueBench1RmKg ?? null,
    a2StubbornBench: a2s.days.at(-1)?.trueBench1RmKg ?? null,
    a3ReentryRegressions,
    a4FalsePlateauDaysBefore75,
    a4TruePlateauDetectedAt,
    a5PlaybookSlugs: a5.scientistStats.playbookEntries.map((p) => `${p.slug} (${p.status})`),
  });

  if (args.out) {
    const outPath = path.resolve(args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, md, 'utf-8');
    console.log(`[time-machine] Scorecard escrito en ${outPath}`);
  } else {
    console.log(md);
  }
}

main();
