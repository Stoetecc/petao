import glossaryEsJson from '../i18n/locales/glossary.es.json';

export type GlossaryTermId =
  | 'acwr'
  | 'hrv'
  | 'ema'
  | 'bmr'
  | 'imc'
  | 'ffmi'
  | 'readiness'
  | 'z_score'
  | 'baseline_sigma'
  | 'rhr'
  | 'sleep_debt'
  | 'sleep_deep'
  | 'sleep_rem'
  | 'autonomic'
  | 'assimilation'
  | 'e1rm'
  | 'rir'
  | 'effective_sets'
  | 'pr'
  | 'tonnage'
  | 'deload'
  | 'plateau'
  | 'spearman_rho'
  | 'lag'
  | 'conditioned_comparison'
  | 'sample_size'
  | 'coverage'
  | 'deterministic_signals'
  | 'circadian_regularity'
  | 'lean_mass'
  | 'max_hr_tanaka'
  | 'linked_telemetry'
  | 'nocturnal_strain'
  | 'sleep_efficiency'
  | 'social_jetlag'
  | 'whtr'
  | 'rfm'
  | 'tissue_partition'
  | 'relative_strength'
  | 'spo2'
  | 'respiratory_rate'
  | 'skin_temp'
  | 'autonomic_quadrant'
  | 'bia'
  | 'hydration_noise'
  | 'v_taper'
  | 'whr'
  | 'pal'
  | 'energy_flux'
  | 'cliffs_delta'
  | 'muscle_freshness'
  | 'playbook'
  | 'session_load'
  | 'intra_set_fatigue'
  | 'natural_climb'
  | 'climbing_flash'
  | 'climbing_pyramid'
  | 'climbing_send_rate'
  | 'climbing_interference'
  | 'mev_mrv'
  | 'load_monotony'
  | 'partial_correlation'
  | 'climbing_antagonists'
  | 'cardiac_efficiency'
  | 'lufs'
  | 'weight_eta'
  | 'hr_zones'
  | 'cardiac_drift'
  | 'aerobic_load'
  | 'aerobic_efficiency'
  | 'cadence_spm'
  | 'stride_length'
  | 'pacing_splits'
  | 'hr_polarization'
  | 'gpx_tcx'
  | 'elevation_gain';

export interface GlossaryEntry {
  id: GlossaryTermId;
  title: string;
  category: string;
  description: string;
  howToRead?: string;
}

export const GLOSSARY: Record<GlossaryTermId, GlossaryEntry> = glossaryEsJson as Record<GlossaryTermId, GlossaryEntry>;

let cachedEnglishGlossary: Record<GlossaryTermId, GlossaryEntry> | null = null;
let englishGlossaryPromise: Promise<Record<GlossaryTermId, GlossaryEntry>> | null = null;

export function getLoadedGlossaryEntry(termId: GlossaryTermId, locale: 'es' | 'en'): GlossaryEntry {
  if (locale === 'en' && cachedEnglishGlossary?.[termId]) return cachedEnglishGlossary[termId];
  return GLOSSARY[termId];
}

export function loadEnglishGlossary(): Promise<Record<GlossaryTermId, GlossaryEntry>> {
  if (cachedEnglishGlossary) return Promise.resolve(cachedEnglishGlossary);
  if (!englishGlossaryPromise) {
    englishGlossaryPromise = import('../i18n/locales/glossary.en.json').then((mod) => {
      cachedEnglishGlossary = (mod.default ?? mod) as Record<GlossaryTermId, GlossaryEntry>;
      return cachedEnglishGlossary;
    });
  }
  return englishGlossaryPromise;
}

export type GlossaryTextSegment =
  | { type: 'text'; text: string }
  | { type: 'term'; text: string; termId: GlossaryTermId };

interface GlossaryRule {
  termId: GlossaryTermId;
  pattern: string;
  caseSensitive?: boolean;
}

const RAW_RULES: GlossaryRule[] = [
  // Multi-word / specific phrases first
  { termId: 'spearman_rho', pattern: 'Correlaciones de Spearman' },
  { termId: 'spearman_rho', pattern: 'correlación de Spearman' },
  { termId: 'spearman_rho', pattern: 'Spearman' },
  { termId: 'conditioned_comparison', pattern: 'comparativas condicionadas' },
  { termId: 'conditioned_comparison', pattern: 'comparativa condicionada' },
  { termId: 'baseline_sigma', pattern: 'base 30d ± 1σ' },
  { termId: 'baseline_sigma', pattern: '± 1σ' },
  { termId: 'assimilation', pattern: 'Estado de asimilación' },
  { termId: 'deterministic_signals', pattern: 'Señales deterministas' },
  { termId: 'autonomic', pattern: 'Fatiga autonómica' },
  { termId: 'autonomic', pattern: 'recuperación autonómica' },
  { termId: 'autonomic', pattern: 'Respuesta autonómica' },
  { termId: 'autonomic', pattern: 'caída autonómica' },
  { termId: 'autonomic', pattern: 'nivel autonómico' },
  { termId: 'autonomic', pattern: 'Autonómico' },
  { termId: 'sleep_debt', pattern: 'Deuda acumulada de sueño' },
  { termId: 'sleep_debt', pattern: 'Deuda acumulada \\(7d\\)' },
  { termId: 'sleep_debt', pattern: 'deuda de sueño' },
  { termId: 'sleep_debt', pattern: 'Deuda 7d' },
  { termId: 'circadian_regularity', pattern: 'Irregularidad horaria de sueño' },
  { termId: 'circadian_regularity', pattern: 'Regularidad horaria' },
  { termId: 'circadian_regularity', pattern: 'Desv\\. acostarse' },
  { termId: 'nocturnal_strain', pattern: 'Tensión nocturna' },
  { termId: 'sleep_efficiency', pattern: 'Eficiencia de sueño' },
  { termId: 'social_jetlag', pattern: 'Jet lag social' },
  { termId: 'tissue_partition', pattern: 'Partición de tejido' },
  { termId: 'relative_strength', pattern: 'Fuerza relativa' },
  { termId: 'spo2', pattern: 'saturación de oxígeno' },
  { termId: 'respiratory_rate', pattern: 'frecuencia respiratoria' },
  { termId: 'respiratory_rate', pattern: 'frec\\. respiratoria' },
  { termId: 'skin_temp', pattern: 'temperatura cutánea' },
  { termId: 'skin_temp', pattern: 'desviación térmica' },
  { termId: 'skin_temp', pattern: 'ΔTemp(?:\\s+(?:cutánea|piel))?' },
  { termId: 'autonomic_quadrant', pattern: 'Cuadrante 2D' },
  { termId: 'autonomic_quadrant', pattern: 'fatiga simpática' },
  { termId: 'autonomic_quadrant', pattern: 'supercompensación' },
  { termId: 'bia', pattern: 'báscula BIA' },
  { termId: 'bia', pattern: 'bioimpedancia' },
  { termId: 'hydration_noise', pattern: 'ruido hídrico' },
  { termId: 'v_taper', pattern: 'Índice V-Taper' },
  { termId: 'v_taper', pattern: 'V-Taper' },
  { termId: 'pal', pattern: 'Factor PAL' },
  { termId: 'energy_flux', pattern: 'flujo energético empírico' },
  { termId: 'energy_flux', pattern: 'balance tisular real' },
  { termId: 'energy_flux', pattern: 'ingesta inferida' },
  { termId: 'cliffs_delta', pattern: "Cliff's\\s*d(?:\\s*=\\s*[+-]?\\d+(?:[.,]\\d+)?)?" },
  { termId: 'cliffs_delta', pattern: 'Delta de Cliff' },
  { termId: 'muscle_freshness', pattern: 'frescura muscular' },
  { termId: 'playbook', pattern: 'Playbook fisiológico' },
  { termId: 'playbook', pattern: 'Playbook activo' },
  { termId: 'session_load', pattern: 'carga de (?:la )?sesión' },
  { termId: 'session_load', pattern: 'Carga sesión' },
  { termId: 'intra_set_fatigue', pattern: 'fatiga intra-serie' },
  { termId: 'intra_set_fatigue', pattern: 'caída (?:de )?reps intra-serie' },
  { termId: 'natural_climb', pattern: 'Natural Climb' },
  { termId: 'climbing_flash', pattern: 'A vista\\s*\\/\\s*Flash' },
  { termId: 'climbing_flash', pattern: 'grado consolidado' },
  { termId: 'effective_sets', pattern: 'Series efectivas' },
  { termId: 'tonnage', pattern: 'Tonelaje acumulado' },
  { termId: 'tonnage', pattern: 'tonelaje' },
  { termId: 'linked_telemetry', pattern: 'Telemetría vinculada' },
  { termId: 'lean_mass', pattern: 'Masa magra' },
  { termId: 'deload', pattern: 'Semana de descarga' },
  { termId: 'deload', pattern: 'Fase de descarga' },
  { termId: 'deload', pattern: 'Descargas detectadas' },
  { termId: 'deload', pattern: 'deload' },
  { termId: 'lag', pattern: 'desfase temporal' },
  { termId: 'lag', pattern: 'desfase \\(0[–-]3d\\)' },
  { termId: 'lag', pattern: '\\+24\\s*h' },
  { termId: 'lag', pattern: '\\+48\\s*h' },
  { termId: 'sleep_deep', pattern: 'Sueño profundo' },
  { termId: 'rhr', pattern: 'FC en reposo' },
  { termId: 'rhr', pattern: 'FC reposo' },
  { termId: 'rhr', pattern: 'FC rep' },
  { termId: 'max_hr_tanaka', pattern: 'FC máx\\. estimada \\(Tanaka\\)' },
  { termId: 'max_hr_tanaka', pattern: 'FC máx\\. est\\.' },
  { termId: 'bmr', pattern: 'Metabolismo basal \\(TMB\\)' },
  { termId: 'ema', pattern: 'curva EMA' },
  { termId: 'ema', pattern: 'Peso EMA' },
  { termId: 'ema', pattern: 'tendencia EMA' },
  { termId: 'z_score', pattern: 'z-score' },
  { termId: 'coverage', pattern: 'Cobertura baja' },
  { termId: 'plateau', pattern: 'plateaus' },
  { termId: 'plateau', pattern: 'plateau' },
  { termId: 'plateau', pattern: 'Estancamiento' },
  { termId: 'readiness', pattern: 'Readiness' },
  { termId: 'e1rm', pattern: '1RM estimado \\(Epley\\)' },
  { termId: 'e1rm', pattern: '1RM est\\.' },
  { termId: 'load_monotony', pattern: 'monotonía de carga' },
  { termId: 'load_monotony', pattern: 'monotonía alta' },
  { termId: 'load_monotony', pattern: 'monotonía' },
  { termId: 'partial_correlation', pattern: 'Correlaciones parciales' },
  { termId: 'partial_correlation', pattern: 'correlación parcial' },
  { termId: 'partial_correlation', pattern: 'rho parcial' },
  { termId: 'partial_correlation', pattern: 'ρ parcial' },
  { termId: 'climbing_antagonists', pattern: 'Antagonistas de escalada' },
  { termId: 'climbing_antagonists', pattern: 'Antagonistas escalada' },
  { termId: 'climbing_antagonists', pattern: 'antagonistas' },
  { termId: 'cardiac_efficiency', pattern: 'eficiencia cardíaca' },
  { termId: 'cardiac_efficiency', pattern: 'eficiencia cardiaca' },
  { termId: 'weight_eta', pattern: 'ETA meta' },
  { termId: 'hr_zones', pattern: 'zonas de frecuencia cardíaca' },
  { termId: 'hr_zones', pattern: 'zonas de FC' },
  { termId: 'cardiac_drift', pattern: 'deriva cardíaca' },
  { termId: 'cardiac_drift', pattern: 'deriva cardiaca' },
  { termId: 'cardiac_drift', pattern: 'desacoplamiento cardíaco' },
  { termId: 'aerobic_load', pattern: 'carga aeróbica' },
  { termId: 'aerobic_load', pattern: 'carga aerobica' },
  { termId: 'aerobic_efficiency', pattern: 'eficiencia aeróbica' },
  { termId: 'aerobic_efficiency', pattern: 'eficiencia aerobica' },
  { termId: 'cadence_spm', pattern: 'cadencia' },
  { termId: 'cadence_spm', pattern: 'spm' },
  { termId: 'stride_length', pattern: 'longitud de zancada' },
  { termId: 'stride_length', pattern: 'zancada' },
  { termId: 'pacing_splits', pattern: 'parciales por kilómetro' },
  { termId: 'pacing_splits', pattern: 'negative split' },
  { termId: 'pacing_splits', pattern: 'positive split' },
  { termId: 'pacing_splits', pattern: 'pacing' },
  { termId: 'hr_polarization', pattern: 'polarización de FC' },
  { termId: 'hr_polarization', pattern: 'polarizacion de FC' },
  { termId: 'hr_polarization', pattern: 'polarización aeróbica' },
  { termId: 'hr_polarization', pattern: 'polarizacion aerobica' },
  { termId: 'hr_polarization', pattern: 'Z1[–-]Z2' },
  { termId: 'hr_polarization', pattern: 'Z3[–-]Z4' },
  { termId: 'elevation_gain', pattern: 'desnivel positivo' },
  { termId: 'elevation_gain', pattern: 'desnivel acumulado' },

  // Case-sensitive acronyms and exact tokens
  { termId: 'mev_mrv', pattern: 'MEV', caseSensitive: true },
  { termId: 'mev_mrv', pattern: 'MRV', caseSensitive: true },
  { termId: 'lufs', pattern: 'LUFS', caseSensitive: true },
  { termId: 'gpx_tcx', pattern: 'GPX', caseSensitive: true },
  { termId: 'gpx_tcx', pattern: 'TCX', caseSensitive: true },
  { termId: 'acwr', pattern: 'ACWR', caseSensitive: true },
  { termId: 'hrv', pattern: 'HRV', caseSensitive: true },
  { termId: 'hrv', pattern: 'VFC', caseSensitive: true },
  { termId: 'rhr', pattern: 'RHR', caseSensitive: true },
  { termId: 'ema', pattern: 'EMA', caseSensitive: true },
  { termId: 'bmr', pattern: 'BMR', caseSensitive: true },
  { termId: 'bmr', pattern: 'TMB', caseSensitive: true },
  { termId: 'imc', pattern: 'IMC', caseSensitive: true },
  { termId: 'imc', pattern: 'BMI', caseSensitive: true },
  { termId: 'ffmi', pattern: 'FFMI', caseSensitive: true },
  { termId: 'whtr', pattern: 'WHtR', caseSensitive: true },
  { termId: 'rfm', pattern: 'RFM', caseSensitive: true },
  { termId: 'e1rm', pattern: 'e1RM', caseSensitive: true },
  { termId: 'e1rm', pattern: '1RM', caseSensitive: true },
  { termId: 'rir', pattern: 'RIR', caseSensitive: true },
  { termId: 'sleep_rem', pattern: 'REM', caseSensitive: true },
  { termId: 'pr', pattern: 'PR\\(s\\)', caseSensitive: true },
  { termId: 'pr', pattern: 'PRs', caseSensitive: true },
  { termId: 'pr', pattern: 'PR', caseSensitive: true },
  { termId: 'spo2', pattern: 'SpO₂', caseSensitive: true },
  { termId: 'spo2', pattern: 'SpO2', caseSensitive: true },
  { termId: 'respiratory_rate', pattern: 'FR', caseSensitive: true },
  { termId: 'bia', pattern: 'BIA', caseSensitive: true },
  { termId: 'whr', pattern: 'WHR', caseSensitive: true },
  { termId: 'pal', pattern: 'PAL', caseSensitive: true },
  { termId: 'playbook', pattern: 'Playbook', caseSensitive: true },
];

// Statistical patterns handled separately so symbols like |ρ|, z -1.8, n=13 match cleanly
const STAT_PATTERNS: Array<{ termId: GlossaryTermId; regex: RegExp }> = [
  {
    termId: 'spearman_rho',
    regex: /\|ρ\|(?=\s|$|[≥=])|(?<![A-Za-zÀ-ÿ0-9_])ρ(?![A-Za-zÀ-ÿ0-9_])/g,
  },
  {
    termId: 'sample_size',
    regex: /(?<![A-Za-zÀ-ÿ0-9_])n\s*[=≥]\s*\d+/g,
  },
  {
    termId: 'z_score',
    regex: /(?<![A-Za-zÀ-ÿ0-9_])z\s*[+-]\d+(?:[.,]\d+)?/g,
  },
  {
    termId: 'lag',
    regex: /(?<![A-Za-zÀ-ÿ0-9_])\+[1-3]d(?![A-Za-zÀ-ÿ0-9_])/g,
  },
  {
    termId: 'cliffs_delta',
    regex: /(?<![A-Za-zÀ-ÿ0-9_])d\s*=\s*[+-]?\d+(?:[.,]\d+)?/g,
  },
  {
    termId: 'elevation_gain',
    regex: /(?<![A-Za-zÀ-ÿ0-9_])desnivel\s*\+(?=\s|\d|$)/gi,
  },
];

interface MatchCandidate {
  start: number;
  end: number;
  termId: GlossaryTermId;
}

const WORD_BEFORE = '(?<![A-Za-zÀ-ÿ0-9_])';
const WORD_AFTER = '(?![A-Za-zÀ-ÿ0-9_])';

const COMPILED_RULES: Array<{ termId: GlossaryTermId; regex: RegExp }> = RAW_RULES.map((rule) => {
  // Plus-prefixed tokens like "+24 h" cannot rely on \w word-before boundary after whitespace/paren alone if preceded by "("
  const needsLeftWordBoundary = !rule.pattern.startsWith('\\+') && !rule.pattern.startsWith('±');
  const flags = rule.caseSensitive ? 'g' : 'gi';
  const source = `${needsLeftWordBoundary ? WORD_BEFORE : '(?<![0-9])'}${rule.pattern}${WORD_AFTER}`;
  return {
    termId: rule.termId,
    regex: new RegExp(source, flags),
  };
});

export function tokenizeGlossaryText(
  text: string,
  options?: {
    onlyFirstPerTerm?: boolean;
    excludeIds?: GlossaryTermId[];
    seenTerms?: Set<GlossaryTermId>;
  }
): GlossaryTextSegment[] {
  if (!text) return [];

  const excludeSet = options?.excludeIds ? new Set(options.excludeIds) : null;
  const seen = options?.seenTerms ?? (options?.onlyFirstPerTerm ? new Set<GlossaryTermId>() : null);
  const candidates: MatchCandidate[] = [];

  const collect = (termId: GlossaryTermId, regex: RegExp) => {
    if (excludeSet?.has(termId)) return;
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      if (m[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      candidates.push({
        start: m.index,
        end: m.index + m[0].length,
        termId,
      });
    }
  };

  for (const rule of COMPILED_RULES) {
    collect(rule.termId, rule.regex);
  }
  for (const stat of STAT_PATTERNS) {
    collect(stat.termId, stat.regex);
  }

  if (candidates.length === 0) {
    return [{ type: 'text', text }];
  }

  // Prefer earliest start, then longest match (more specific phrase wins)
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);

  const accepted: MatchCandidate[] = [];
  let cursor = 0;
  for (const c of candidates) {
    if (c.start < cursor) continue;
    if (options?.onlyFirstPerTerm && seen?.has(c.termId)) continue;
    accepted.push(c);
    seen?.add(c.termId);
    cursor = c.end;
  }

  if (accepted.length === 0) {
    return [{ type: 'text', text }];
  }

  const segments: GlossaryTextSegment[] = [];
  let pos = 0;
  for (const match of accepted) {
    if (match.start > pos) {
      segments.push({ type: 'text', text: text.slice(pos, match.start) });
    }
    segments.push({
      type: 'term',
      text: text.slice(match.start, match.end),
      termId: match.termId,
    });
    pos = match.end;
  }
  if (pos < text.length) {
    segments.push({ type: 'text', text: text.slice(pos) });
  }

  return segments;
}
