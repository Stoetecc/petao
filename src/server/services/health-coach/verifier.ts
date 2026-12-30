import type {
  CoachEvidenceItemDTO,
  CoachOutputDTO,
  CoachVerificationDTO,
} from '../../../shared/types.js';
import { flattenCoachOutputText, numberCheck } from './validate.js';

const DANGLING_CONNECTOR_END_RE =
  /\b(?:de|del|al|en|con|por|para|hacia|según|segun|que|y|e|o|u|of|to|for|with|in|and|or)\s*$/i;

function tokenizeNormalizedWords(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-zà-ÿ0-9]+/gi);
  return matches ?? [];
}

function hasRepeatedNgramLoop(words: string[], n = 5, minRepeats = 3): boolean {
  if (words.length < n * minRepeats) return false;
  const counts = new Map<string, number>();
  for (let i = 0; i <= words.length - n; i += 1) {
    const gram = words.slice(i, i + n).join(' ');
    const next = (counts.get(gram) ?? 0) + 1;
    if (next >= minRepeats) return true;
    counts.set(gram, next);
  }
  return false;
}

/**
 * Detecta bucles de repetición, longitudes descontroladas, colas clonadas entre bullets
 * y truncamientos o artefactos literales (`/n/n`) que el chequeo numérico por sí solo no ve.
 */
export function detectProseDegenerationIssues(output: CoachOutputDTO): string[] {
  const issues: string[] = [];

  const fields: Array<{ label: string; text: string; maxChars: number }> = [
    { label: 'titular', text: output.titular, maxChars: 180 },
    { label: 'resumen', text: output.resumen, maxChars: 950 },
    ...output.logros.map((it, i) => ({ label: `logros[${i}]`, text: it.texto, maxChars: 520 })),
    ...output.alertas.map((it, i) => ({ label: `alertas[${i}]`, text: it.texto, maxChars: 520 })),
    ...output.comparativa.map((it, i) => ({
      label: `comparativa[${i}]`,
      text: it.texto,
      maxChars: 520,
    })),
    ...(output.diagnostico_cruzado ?? []).map((it, i) => ({
      label: `diagnostico_cruzado[${i}]`,
      text: it.texto,
      maxChars: 520,
    })),
    ...output.sugerencias.map((it, i) => ({
      label: `sugerencias[${i}]`,
      text: it.texto,
      maxChars: 520,
    })),
  ];

  const overlongLabels: string[] = [];
  const loopedLabels: string[] = [];
  const corruptedLabels: string[] = [];

  for (const field of fields) {
    const trimmed = field.text.trim();
    if (!trimmed) continue;

    if (trimmed.length > field.maxChars) {
      overlongLabels.push(`${field.label} (${trimmed.length} > ${field.maxChars} car.)`);
    }

    const words = tokenizeNormalizedWords(trimmed);
    if (hasRepeatedNgramLoop(words, 5, 3)) {
      loopedLabels.push(field.label);
    }

    const hasSlashNewlineArtifact = /(?:\/n\/n|(?:\/n|\\n)\s*$)/i.test(trimmed);
    const strippedArtifacts = trimmed.replace(/(?:\/n|\\n)+\s*$/gi, '').trim();
    const hasDanglingConnector =
      words.length >= 8 &&
      !/[.!?…)"»]$/.test(strippedArtifacts) &&
      DANGLING_CONNECTOR_END_RE.test(strippedArtifacts);

    if (hasSlashNewlineArtifact || hasDanglingConnector) {
      corruptedLabels.push(field.label);
    }
  }

  const sectionsForTailCheck: Array<{ name: string; items: string[] }> = [
    { name: 'sugerencias', items: output.sugerencias.map((s) => s.texto) },
    { name: 'logros', items: output.logros.map((s) => s.texto) },
    { name: 'alertas', items: output.alertas.map((s) => s.texto) },
    { name: 'comparativa', items: output.comparativa.map((s) => s.texto) },
    { name: 'diagnostico_cruzado', items: (output.diagnostico_cruzado ?? []).map((s) => s.texto) },
  ];
  const clonedSections: string[] = [];
  for (const sec of sectionsForTailCheck) {
    if (sec.items.length < 2) continue;
    const seenTails = new Set<string>();
    for (const itemText of sec.items) {
      const words = tokenizeNormalizedWords(itemText);
      if (words.length < 7) continue;
      const tail = words.slice(-7).join(' ');
      if (seenTails.has(tail)) {
        clonedSections.push(sec.name);
        break;
      }
      seenTails.add(tail);
    }
  }

  if (loopedLabels.length > 0) {
    issues.push(
      `Bucle de repetición detectado en ${loopedLabels.join(', ')}. Redacta cada idea una sola vez sin repetir fragmentos.`
    );
  }
  if (clonedSections.length > 0) {
    issues.push(
      `Coletillas o frases clonadas entre elementos de ${clonedSections.join(', ')}. Cada punto debe ser distinto y conciso.`
    );
  }
  if (corruptedLabels.length > 0) {
    issues.push(
      `Texto truncado o con artefactos literales ('/n') en ${corruptedLabels.join(', ')}. Cierra cada frase en español limpio con punto final.`
    );
  }
  if (overlongLabels.length > 0) {
    issues.push(
      `Textos excesivamente largos en ${overlongLabels.join(', ')}. Resume cada punto en 1–2 frases directas.`
    );
  }

  return issues;
}

export function verifyCoachOutputV2(params: {
  output: CoachOutputDTO;
  evidenceById: Record<string, CoachEvidenceItemDTO>;
  groundingData: unknown;
}): CoachVerificationDTO {
  const { output, evidenceById, groundingData } = params;

  const citedRefs = new Set<string>();
  const collectRefs = (refs?: string[]) => {
    for (const r of refs ?? []) {
      const clean = r.trim();
      if (clean) citedRefs.add(clean);
    }
  };

  for (const item of output.logros) collectRefs(item.evidenceRefs);
  for (const item of output.alertas) collectRefs(item.evidenceRefs);
  for (const item of output.comparativa) collectRefs(item.evidenceRefs);
  for (const item of output.diagnostico_cruzado ?? []) collectRefs(item.evidenceRefs);

  const invalidEvidenceRefs: string[] = [];
  let verifiedRefsCount = 0;
  for (const ref of citedRefs) {
    if (evidenceById[ref]) {
      verifiedRefsCount += 1;
    } else {
      invalidEvidenceRefs.push(ref);
    }
  }

  const check = numberCheck(flattenCoachOutputText(output), groundingData);
  const issues: string[] = [];

  if (invalidEvidenceRefs.length > 0) {
    issues.push(
      `IDs de evidencia inexistentes: ${invalidEvidenceRefs.join(', ')}. Usa únicamente IDs válidos del catálogo o de las herramientas.`
    );
  }
  if (check.unmatched.length > 0) {
    issues.push(
      `Números no encontrados en los datos reales: ${check.unmatched.join(', ')}. Elimínalos o usa la cifra exacta presente en los datos.`
    );
  }

  const hasCatalogItems = Object.keys(evidenceById).length > 0;
  const hasFactualItems =
    output.logros.length > 0 ||
    output.alertas.length > 0 ||
    output.comparativa.length > 0 ||
    (output.diagnostico_cruzado?.length ?? 0) > 0;

  if (hasCatalogItems && hasFactualItems && verifiedRefsCount === 0) {
    issues.push(
      'Debes citar al menos un evidenceRef válido en logros, alertas, comparativa o diagnostico_cruzado.'
    );
  }

  const telegraphicTexts: string[] = [];
  for (const item of [
    ...output.logros,
    ...output.alertas,
    ...output.comparativa,
    ...(output.diagnostico_cruzado ?? []),
  ]) {
    const words = item.texto.trim().split(/\s+/).filter(Boolean);
    if (words.length > 0 && words.length < 5) {
      telegraphicTexts.push(`"${item.texto.trim()}"`);
    }
  }
  if (telegraphicTexts.length > 0) {
    issues.push(
      `Textos demasiado telegráficos (< 5 palabras) en logros/alertas/comparativa: ${telegraphicTexts.join(', ')}. Redacta frases completas con contexto y cifras reales.`
    );
  }

  issues.push(...detectProseDegenerationIssues(output));

  return {
    passed: issues.length === 0,
    repaired: false,
    verifiedRefsCount,
    invalidEvidenceRefs,
    unmatchedNumbers: check.unmatched,
    issues,
  };
}
