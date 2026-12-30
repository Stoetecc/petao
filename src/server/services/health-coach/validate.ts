import type { CoachNumberCheckDTO, CoachOutputDTO } from '../../../shared/types.js';

const INLINE_EVIDENCE_REF_RE =
  /\s*[\(\[]\s*(?:ref\s*:\s*)?(?:wakeup|sig|day|week|month|climb|cardio|workout|tool|mem|play|corr|cond|pcorr|mat2x2|mrv|ex|body|quality|checkin|music):[^\)\]]*[\)\]]/gi;

/**
 * Cleans stray inline evidence-ID references and dangling Markdown markers from coach prose.
 */
export function sanitizeCoachProse(text: string): string {
  let cleaned = text
    .replace(INLINE_EVIDENCE_REF_RE, '')
    .replace(/([.!?])(?:\*\*|_)+(?=\s|$)/g, '$1')
    .replace(/([A-Za-zÀ-ÿ0-9])_(?=\s|$)/g, '$1');

  const boldMatches = cleaned.match(/\*\*/g);
  if (boldMatches && boldMatches.length % 2 === 1) {
    cleaned = cleaned.replace(/\*\*/g, '');
  }

  return cleaned
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/**
 * Applies `sanitizeCoachProse` across all visible text fields of a CoachOutputDTO.
 */
export function sanitizeCoachOutput(output: CoachOutputDTO): CoachOutputDTO {
  return {
    ...output,
    titular: sanitizeCoachProse(output.titular),
    resumen: sanitizeCoachProse(output.resumen),
    logros: output.logros.map((item) => ({ ...item, texto: sanitizeCoachProse(item.texto) })),
    alertas: output.alertas.map((item) => ({ ...item, texto: sanitizeCoachProse(item.texto) })),
    comparativa: output.comparativa.map((item) => ({
      ...item,
      texto: sanitizeCoachProse(item.texto),
    })),
    diagnostico_cruzado: (output.diagnostico_cruzado ?? []).map((item) => ({
      ...item,
      texto: sanitizeCoachProse(item.texto),
    })),
    sugerencias: output.sugerencias.map((item) => ({
      ...item,
      texto: sanitizeCoachProse(item.texto),
    })),
    hipotesis_nuevas: (output.hipotesis_nuevas ?? []).map((item) => ({
      ...item,
      texto: sanitizeCoachProse(item.texto),
    })),
    hipotesis_revisadas: (output.hipotesis_revisadas ?? []).map((item) => ({
      ...item,
      texto: sanitizeCoachProse(item.texto),
    })),
    ...(output.hipotesis_ejecutables
      ? {
          hipotesis_ejecutables: output.hipotesis_ejecutables.map((item) => ({
            ...item,
            titulo: sanitizeCoachProse(item.titulo),
            texto: sanitizeCoachProse(item.texto),
          })),
        }
      : {}),
  };
}

const DETERMINISTIC_TEXT_KEYS = new Set([
  'bestLoadLabel',
  'loadLabel',
  'summary',
  'interpretation',
  'statusSummary',
  'conditionALabel',
  'conditionBLabel',
  'title',
  'label',
]);

const DURATION_MINUTE_KEY_RE =
  /(?:sleep|duration|debt|minutes|min|jetlag|stdMin|activeMin|listening|silence)/i;

function collectNumbers(
  value: unknown,
  out: Set<number>,
  minuteOut: Set<number>,
  clockMinutesOut: Set<number>,
  key?: string,
  parentIsMinutes = false,
  depth = 0
): void {
  const isPctKey = Boolean(key && /pct$/i.test(key));
  const keyIsMinutes = Boolean(key && DURATION_MINUTE_KEY_RE.test(key) && !isPctKey);
  const inMinuteContext = (parentIsMinutes && !isPctKey) || keyIsMinutes;

  if (typeof value === 'number' && Number.isFinite(value)) {
    out.add(value);
    out.add(Math.abs(value));
    if (inMinuteContext && Number.isInteger(value) && Math.abs(value) >= 30 && Math.abs(value) <= 3000) {
      minuteOut.add(Math.abs(value));
    }
    return;
  }
  if (typeof value === 'string') {
    // Capture HH:MM clock values into dedicated clock pool (never dump raw h/m into global allowed)
    const clock = value.match(/^(\d{2}):(\d{2})$/);
    if (clock) {
      const h = Number(clock[1]);
      const m = Number(clock[2]);
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        clockMinutesOut.add(h * 60 + m);
      }
      return;
    }
    // Only allow YYYY-MM-DD components from root/header level (avoid polluting 1..31 from history arrays)
    const dateMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateMatch) {
      if (depth <= 1) {
        out.add(Number(dateMatch[1]));
        out.add(Number(dateMatch[2]));
        out.add(Number(dateMatch[3]));
      }
      return;
    }
    // Extract numeric values embedded in deterministic option labels, signals, or conditioned text
    if (key && DETERMINISTIC_TEXT_KEYS.has(key)) {
      const embedded = value.match(/\d+(?:[.,]\d+)?/g);
      if (embedded) {
        for (const tok of embedded) {
          const parsed = Number(tok.replace(',', '.'));
          if (Number.isFinite(parsed)) out.add(Math.abs(parsed));
        }
      }
      const embeddedMin = value.matchAll(/(\d+)\s*min\b/gi);
      for (const m of embeddedMin) {
        const mins = Number(m[1]);
        if (Number.isInteger(mins) && mins >= 30 && mins <= 3000) {
          minuteOut.add(mins);
        }
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectNumbers(item, out, minuteOut, clockMinutesOut, key, inMinuteContext, depth + 1);
    }
    return;
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const objIsMinutes = inMinuteContext || obj.unit === 'min';
    for (const [k, v] of Object.entries(obj)) {
      collectNumbers(v, out, minuteOut, clockMinutesOut, k, objIsMinutes, depth + 1);
    }
  }
}

function addDerivedMinuteEquivalents(minuteValues: Set<number>, out: Set<number>): void {
  for (const n of minuteValues) {
    // For integer minute values (30..3000), allow decimal hours (and exact integer hours)
    // without dumping stray `n % 60` minute remainders into the global allowed pool.
    if (Number.isInteger(n) && n >= 30 && n <= 3000) {
      out.add(Math.round((n / 60) * 10) / 10);
      if (n % 60 === 0) {
        out.add(n / 60);
      }
    }
  }
}

function isAllowedClockCandidate(mins: number, allowedClockMinutes: Set<number>): boolean {
  for (const a of allowedClockMinutes) {
    const diff = Math.abs(mins - a);
    if (Math.min(diff, 1440 - diff) <= 2) return true;
  }
  return false;
}

function parseSpanishNumberToken(raw: string): number | null {
  let cleaned = raw
    .replace(/(?:ms|kg|km|min|bpm|ppm|kcal|cm|h|m|d|s|%)$/i, '')
    .trim();
  // Thousand separator: 1.234 or 10.000 (never 0.125 which is a decimal)
  if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '');
  } else if (/^[1-9]\d{0,2}(,\d{3})+$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, '');
  } else {
    cleaned = cleaned.replace(',', '.');
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.abs(num) : null;
}

function isAllowedCandidate(num: number, allowed: Set<number>): boolean {
  for (const a of allowed) {
    const tol = Math.max(0.15, Math.abs(a) * 0.015);
    if (Math.abs(num - a) <= tol) return true;
  }
  return false;
}

/**
 * Flattens all user-facing text sections of a coach report (including suggestions)
 * for numeric verification so invented numbers cannot slip through unverified.
 */
export function flattenCoachOutputText(output: CoachOutputDTO): string {
  const parts: string[] = [output.titular, output.resumen];
  for (const item of output.logros) {
    parts.push(item.texto);
    if (item.metricas?.length) parts.push(item.metricas.join(' '));
  }
  for (const item of output.alertas) {
    parts.push(item.texto);
    if (item.metricas?.length) parts.push(item.metricas.join(' '));
  }
  for (const item of output.comparativa) {
    parts.push(item.texto);
    if (item.metricas?.length) parts.push(item.metricas.join(' '));
  }
  for (const item of output.diagnostico_cruzado ?? []) {
    parts.push(item.texto);
  }
  for (const item of output.sugerencias) parts.push(item.texto);
  for (const item of output.hipotesis_nuevas ?? []) parts.push(item.texto);
  for (const item of output.hipotesis_revisadas ?? []) parts.push(item.texto);
  for (const item of output.hipotesis_ejecutables ?? []) {
    parts.push(item.titulo, item.texto);
  }
  return parts.join(' ');
}

/**
 * Verifies whether numeric tokens cited in the coach's output text appear in the input payload
 * (allowing rounding tolerance, standard constants like 100/7/30, and minutes <-> h:min conversions).
 */
export function numberCheck(outputText: string, input: unknown): CoachNumberCheckDTO {
  const allowed = new Set<number>([0, 1, 2, 3, 4, 5, 7, 8, 14, 24, 28, 30, 48, 60, 100]);
  const minuteValues = new Set<number>();
  const allowedClockMinutes = new Set<number>();
  collectNumbers(input, allowed, minuteValues, allowedClockMinutes);
  addDerivedMinuteEquivalents(minuteValues, allowed);

  // Also check explicit "Xh Ymin" / "X h Y min" spans as total minutes
  let textToScan = outputText;
  const durationRegex =
    /(\d+)\s*(?:h(?:oras?|ours?|rs?)?)\s*(?:(?:y|and)\s*)?(\d+)\s*m(?:in(?:utos?|utes?|s)?)?/gi;
  const tokens: Array<{ label: string; value: number }> = [];
  const clockTokens: Array<{ label: string; minutes: number }> = [];

  textToScan = textToScan.replace(durationRegex, (full, hStr: string, mStr: string) => {
    const totalMin = Number(hStr) * 60 + Number(mStr);
    tokens.push({ label: full.trim(), value: totalMin });
    return ' ';
  });

  // Validate HH:MM clock times against dedicated allowedClockMinutes (±2 min tolerance)
  // and remove them before numRegex so they are not split into two loose integers.
  textToScan = textToScan.replace(/\b(\d{1,2}):(\d{2})\b/g, (full, hStr: string, mStr: string) => {
    const h = Number(hStr);
    const m = Number(mStr);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      clockTokens.push({ label: full, minutes: h * 60 + m });
      return ' ';
    }
    return full;
  });

  // Strip ISO dates (YYYY-MM-DD)
  textToScan = textToScan.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');

  const numRegex =
    /(?<![A-Za-zÀ-ÿ_])\d+(?:[.,]\d+)?(?:%|ms|kg|km|min|bpm|ppm|kcal|cm|h|m|d|s)?(?![A-Za-zÀ-ÿ_])/gi;
  let match: RegExpExecArray | null;
  while ((match = numRegex.exec(textToScan)) !== null) {
    const raw = match[0]!;
    const parsed = parseSpanishNumberToken(raw);
    if (parsed !== null) {
      tokens.push({ label: raw, value: parsed });
    }
  }

  let matched = 0;
  const unmatched: string[] = [];
  for (const clk of clockTokens) {
    if (isAllowedClockCandidate(clk.minutes, allowedClockMinutes)) {
      matched += 1;
    } else if (!unmatched.includes(clk.label)) {
      unmatched.push(clk.label);
    }
  }
  for (const tok of tokens) {
    if (isAllowedCandidate(tok.value, allowed)) {
      matched += 1;
    } else if (!unmatched.includes(tok.label)) {
      unmatched.push(tok.label);
    }
  }

  return {
    total: tokens.length + clockTokens.length,
    matched,
    unmatched,
  };
}
