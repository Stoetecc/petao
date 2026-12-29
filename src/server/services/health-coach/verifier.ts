import type {
  CoachEvidenceItemDTO,
  CoachOutputDTO,
  CoachVerificationDTO,
} from '../../../shared/types.js';
import { flattenCoachOutputText, numberCheck } from './validate.js';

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

  return {
    passed: issues.length === 0,
    repaired: false,
    verifiedRefsCount,
    invalidEvidenceRefs,
    unmatchedNumbers: check.unmatched,
    issues,
  };
}
