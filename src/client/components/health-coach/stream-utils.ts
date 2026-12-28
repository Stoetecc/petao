import type { AppLocale } from '../../../shared/i18n.js';
import type { CoachStreamChannel } from '../../../shared/types.js';

export interface StreamToken {
  id: number;
  text: string;
  isSpace: boolean;
  animate: boolean;
  delayMs: number;
}

const KEY_LABELS: Record<string, string> = {
  titular: 'Titular',
  resumen: 'Resumen',
  observaciones: 'Observaciones',
  logros: 'Logros',
  alertas: 'Alertas',
  comparativa: 'Comparativa',
  sugerencias: 'Sugerencias',
  hipotesis_nuevas: 'Hipótesis',
  hipotesis_revisadas: 'Revisión de hipótesis',
  problemas: 'Problemas',
  veredicto: 'Veredicto',
  metricas: 'Métricas',
  texto: '',
  estado: 'Estado',
};

const KEY_LABELS_EN: Record<string, string> = {
  titular: 'Headline',
  resumen: 'Summary',
  observaciones: 'Observations',
  logros: 'Wins',
  alertas: 'Alerts',
  comparativa: 'Comparison',
  sugerencias: 'Suggestions',
  hipotesis_nuevas: 'Hypotheses',
  hipotesis_revisadas: 'Hypothesis review',
  problemas: 'Issues',
  veredicto: 'Verdict',
  metricas: 'Metrics',
  texto: '',
  estado: 'Status',
};

const KNOWN_KEY_PATTERN = new RegExp(
  `(?<=^|[\\s{,\\[])"?(${Object.keys(KEY_LABELS).join('|')})"?\\s*:\\s*`,
  'gi'
);

export function cleanStreamText(
  raw: string,
  channel: CoachStreamChannel | null,
  locale: AppLocale = 'es'
): string {
  if (!raw) return '';

  if (channel === 'thinking') {
    return raw.replace(/\r/g, '').replace(/\s+/g, ' ');
  }

  const labels = locale === 'en' ? KEY_LABELS_EN : KEY_LABELS;
  let text = raw
    .replace(/\\r\\n|\\n|\\r|\\t/g, ' ')
    .replace(KNOWN_KEY_PATTERN, (_match, key: string) => {
      const label = labels[key.toLowerCase()];
      if (label === '') return ' ';
      return label ? ` ${label}: ` : ` ${key}: `;
    })
    .replace(/[{}\[\]"]+/g, '')
    .replace(/,\s*/g, ', ')
    .replace(/\s+/g, ' ');

  // Avoid ugly leading/repeated separators when structural tokens are removed
  text = text.replace(/,\s*(?=[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+:)/g, ' · ');
  return text;
}

export function appendStreamTokens(
  tokens: StreamToken[],
  nextText: string,
  startId: number,
  opts: { animate?: boolean; staggerMs?: number; maxDelayMs?: number } = {}
): { tokens: StreamToken[]; nextId: number } {
  if (!nextText) {
    return { tokens, nextId: startId };
  }

  const pieces = nextText.match(/\S+|\s+/g);
  if (!pieces || pieces.length === 0) {
    return { tokens, nextId: startId };
  }

  const animate = opts.animate ?? true;
  const staggerMs = opts.staggerMs ?? 26;
  const maxDelayMs = opts.maxDelayMs ?? 130;

  let nextId = startId;
  let wordIndex = 0;
  const added: StreamToken[] = [];

  for (const piece of pieces) {
    const isSpace = /^\s+$/.test(piece);
    if (isSpace) {
      added.push({
        id: nextId++,
        text: ' ',
        isSpace: true,
        animate: false,
        delayMs: 0,
      });
    } else {
      const delayMs = animate ? Math.min(wordIndex * staggerMs, maxDelayMs) : 0;
      wordIndex += 1;
      added.push({
        id: nextId++,
        text: piece,
        isSpace: false,
        animate,
        delayMs,
      });
    }
  }

  return {
    tokens: [...tokens, ...added],
    nextId,
  };
}
