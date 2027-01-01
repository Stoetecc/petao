import { describe, expect, it } from 'vitest';
import {
  GLOSSARY,
  loadEnglishGlossary,
  tokenizeGlossaryText,
  type GlossaryTermId,
} from '../src/client/lib/glossary.js';

function matchedTerms(text: string, opts?: Parameters<typeof tokenizeGlossaryText>[1]) {
  return tokenizeGlossaryText(text, opts)
    .filter((s): s is { type: 'term'; text: string; termId: GlossaryTermId } => s.type === 'term')
    .map((s) => ({ termId: s.termId, text: s.text }));
}

describe('glossary', () => {
  it('has complete non-empty entries for every glossary term', async () => {
    const entries = Object.values(GLOSSARY);
    expect(entries.length).toBe(82);
    for (const entry of entries) {
      expect(entry.title.trim().length).toBeGreaterThan(2);
      expect(entry.category.trim().length).toBeGreaterThan(1);
      expect(entry.description.trim().length).toBeGreaterThan(15);
      expect(entry.howToRead?.trim().length ?? 0).toBeGreaterThan(10);
    }

    const wrappedIds: GlossaryTermId[] = [
      'wrapped_consistency',
      'wrapped_strength',
      'wrapped_endurance',
      'wrapped_progression',
      'wrapped_recovery',
      'wrapped_versatility',
    ];
    const enGlossary = await loadEnglishGlossary();
    for (const id of wrappedIds) {
      expect(GLOSSARY[id]?.id).toBe(id);
      expect(GLOSSARY[id]?.description.trim().length).toBeGreaterThan(15);
      expect(enGlossary[id]?.id).toBe(id);
      expect(enGlossary[id]?.description.trim().length).toBeGreaterThan(15);
    }
  });

  it('detects all technical terms from the user screenshot examples', () => {
    // Screenshot 1
    expect(matchedTerms('Pico de carga activa (ACWR)')).toEqual([
      { termId: 'acwr', text: 'ACWR' },
    ]);
    expect(matchedTerms('ACWR actividad 1.78 (7d 54.7 min/d vs 28d 30.7 min/d)')).toEqual([
      { termId: 'acwr', text: 'ACWR' },
    ]);

    // Screenshot 2
    expect(matchedTerms('HRV a +24 h tras entreno exigente vs descanso')).toEqual([
      { termId: 'hrv', text: 'HRV' },
      { termId: 'lag', text: '+24 h' },
    ]);
    expect(matchedTerms('Tras sesiones exigentes tu HRV baja 5 ms (-5.1%) al día siguiente.')).toEqual([
      { termId: 'hrv', text: 'HRV' },
    ]);

    // Screenshot 3
    expect(matchedTerms('Peso medido vs curva EMA × Pasos diarios')).toEqual([
      { termId: 'ema', text: 'curva EMA' },
    ]);
    expect(matchedTerms('Línea cian sólida: tendencia EMA sin ruido hídrico. Puntos claros: pesajes brutos.')).toEqual([
      { termId: 'ema', text: 'tendencia EMA' },
      { termId: 'hydration_noise', text: 'ruido hídrico' },
    ]);

    // Screenshot 4
    expect(matchedTerms('BMR: 1701 kcal')).toEqual([{ termId: 'bmr', text: 'BMR' }]);
    expect(matchedTerms('IMC: 26.2 · FFMI: —')).toEqual([
      { termId: 'imc', text: 'IMC' },
      { termId: 'ffmi', text: 'FFMI' },
    ]);
    expect(matchedTerms('Mejora en eficiencia aeróbica')).toEqual([
      { termId: 'aerobic_efficiency', text: 'eficiencia aeróbica' },
    ]);
    expect(matchedTerms('119 spm · zancada 0.76 m · Negative split')).toEqual([
      { termId: 'cadence_spm', text: 'spm' },
      { termId: 'stride_length', text: 'zancada' },
      { termId: 'pacing_splits', text: 'Negative split' },
    ]);
    expect(matchedTerms('Polarización de FC · exportar GPX · desnivel positivo')).toEqual([
      { termId: 'hr_polarization', text: 'Polarización de FC' },
      { termId: 'gpx_tcx', text: 'GPX' },
      { termId: 'elevation_gain', text: 'desnivel positivo' },
    ]);
  });

  it('detects statistical, autonomic, sleep and strength terms across Coach copy', () => {
    expect(
      matchedTerms('ACWR dual, carga diaria y respuesta HRV / FC reposo sobre base 30d ± 1σ')
    ).toEqual([
      { termId: 'acwr', text: 'ACWR' },
      { termId: 'hrv', text: 'HRV' },
      { termId: 'rhr', text: 'FC reposo' },
      { termId: 'baseline_sigma', text: 'base 30d ± 1σ' },
    ]);

    expect(
      matchedTerms('Correlaciones de Spearman con desfase (0–3d) y comparativas condicionadas')
    ).toEqual([
      { termId: 'spearman_rho', text: 'Correlaciones de Spearman' },
      { termId: 'lag', text: 'desfase (0–3d)' },
      { termId: 'conditioned_comparison', text: 'comparativas condicionadas' },
    ]);

    expect(matchedTerms('HRV 52 ms (z -1.8, base 68 ms) · FC reposo 58 ppm (z +1.6)')).toEqual([
      { termId: 'hrv', text: 'HRV' },
      { termId: 'z_score', text: 'z -1.8' },
      { termId: 'rhr', text: 'FC reposo' },
      { termId: 'z_score', text: 'z +1.6' },
    ]);

    expect(
      matchedTerms('Con sueño corto entrenas más cerca del fallo (-0.5 RIR) y 2 PR(s) en 1RM.')
    ).toEqual([
      { termId: 'rir', text: 'RIR' },
      { termId: 'pr', text: 'PR(s)' },
      { termId: 'e1rm', text: '1RM' },
    ]);
  });

  it('detects newly added health biosensors, body lab, playbook, strength and climbing terms', () => {
    expect(
      matchedTerms('SpO₂ 95.8 % · FR 16.4 rpm · ΔTemp piel +0.6 °C y frecuencia respiratoria')
    ).toEqual([
      { termId: 'spo2', text: 'SpO₂' },
      { termId: 'respiratory_rate', text: 'FR' },
      { termId: 'skin_temp', text: 'ΔTemp piel' },
      { termId: 'respiratory_rate', text: 'frecuencia respiratoria' },
    ]);

    expect(matchedTerms('Cuadrante 2D: supercompensación frente a fatiga simpática')).toEqual([
      { termId: 'autonomic_quadrant', text: 'Cuadrante 2D' },
      { termId: 'autonomic_quadrant', text: 'supercompensación' },
      { termId: 'autonomic_quadrant', text: 'fatiga simpática' },
    ]);

    expect(
      matchedTerms(
        'Contraste BIA vs RFM, ruido hídrico, Índice V-Taper, WHR, Factor PAL, balance tisular real e ingesta inferida'
      )
    ).toEqual([
      { termId: 'bia', text: 'BIA' },
      { termId: 'rfm', text: 'RFM' },
      { termId: 'hydration_noise', text: 'ruido hídrico' },
      { termId: 'v_taper', text: 'Índice V-Taper' },
      { termId: 'whr', text: 'WHR' },
      { termId: 'pal', text: 'Factor PAL' },
      { termId: 'energy_flux', text: 'balance tisular real' },
      { termId: 'energy_flux', text: 'ingesta inferida' },
    ]);

    expect(
      matchedTerms(
        "Cliff's d=0.48 y grande (d=-0.52) en Playbook activo con frescura muscular, fatiga intra-serie, Carga sesión, Natural Climb, A vista / Flash y grado consolidado"
      )
    ).toEqual([
      { termId: 'cliffs_delta', text: "Cliff's d=0.48" },
      { termId: 'cliffs_delta', text: 'd=-0.52' },
      { termId: 'playbook', text: 'Playbook activo' },
      { termId: 'muscle_freshness', text: 'frescura muscular' },
      { termId: 'intra_set_fatigue', text: 'fatiga intra-serie' },
      { termId: 'session_load', text: 'Carga sesión' },
      { termId: 'natural_climb', text: 'Natural Climb' },
      { termId: 'climbing_flash', text: 'A vista / Flash' },
      { termId: 'climbing_flash', text: 'grado consolidado' },
    ]);

    expect(
      matchedTerms(
        'Cubrir MEV sin llegar al MRV, vigilar monotonía alta, correlación parcial, antagonistas, eficiencia cardíaca, LUFS, ETA meta, zonas de frecuencia cardíaca y deriva cardíaca.'
      )
    ).toEqual([
      { termId: 'mev_mrv', text: 'MEV' },
      { termId: 'mev_mrv', text: 'MRV' },
      { termId: 'load_monotony', text: 'monotonía alta' },
      { termId: 'partial_correlation', text: 'correlación parcial' },
      { termId: 'climbing_antagonists', text: 'antagonistas' },
      { termId: 'cardiac_efficiency', text: 'eficiencia cardíaca' },
      { termId: 'lufs', text: 'LUFS' },
      { termId: 'weight_eta', text: 'ETA meta' },
      { termId: 'hr_zones', text: 'zonas de frecuencia cardíaca' },
      { termId: 'cardiac_drift', text: 'deriva cardíaca' },
    ]);
  });

  it('avoids false positives on regular Spanish words', () => {
    const plainSpanish =
      'Esta semana el tema del sistema de entrenamiento tuvo buen precio, progreso, extremo, profesor, frío, palma, playa, tope, flash, bianca, norma y agua en 5 minutos.';
    expect(matchedTerms(plainSpanish)).toEqual([]);
  });

  it('preserves exact text concatenation and supports onlyFirstPerTerm, seenTerms and excludeIds', () => {
    const sample = 'Tu HRV subió hoy, aunque ayer la HRV estaba baja y el ACWR alto.';
    const segmentsAll = tokenizeGlossaryText(sample);
    expect(segmentsAll.map((s) => s.text).join('')).toBe(sample);
    expect(matchedTerms(sample)).toHaveLength(3);

    const seen = new Set<GlossaryTermId>();
    const firstOnly = matchedTerms(sample, { onlyFirstPerTerm: true, seenTerms: seen });
    expect(firstOnly).toEqual([
      { termId: 'hrv', text: 'HRV' },
      { termId: 'acwr', text: 'ACWR' },
    ]);
    expect(seen.has('hrv')).toBe(true);
    expect(seen.has('acwr')).toBe(true);

    // Passing the same seenTerms skips already-annotated terms in subsequent paragraphs
    expect(matchedTerms('Nueva mención de HRV y RIR.', { onlyFirstPerTerm: true, seenTerms: seen })).toEqual([
      { termId: 'rir', text: 'RIR' },
    ]);

    expect(matchedTerms(sample, { excludeIds: ['hrv'] })).toEqual([
      { termId: 'acwr', text: 'ACWR' },
    ]);
  });

  it('matches ASCII dashes in Z1-Z2 / Z3-Z4, numeric elevation gain, and unaccented cardiac drift', () => {
    expect(matchedTerms('80% Z1-Z2 y 20% Z3-Z4 con Desnivel +140 m y deriva cardiaca.')).toEqual([
      { termId: 'hr_polarization', text: 'Z1-Z2' },
      { termId: 'hr_polarization', text: 'Z3-Z4' },
      { termId: 'elevation_gain', text: 'Desnivel +' },
      { termId: 'cardiac_drift', text: 'deriva cardiaca' },
    ]);
  });
});
