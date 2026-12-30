import { describe, expect, it } from 'vitest';
import {
  formatAthleteIdentity,
  getInvestigatorSystemPrompt,
  getSynthesisFinalUserPrompt,
} from '../src/server/services/health-coach/prompts.js';
import { sanitizeCoachOutput } from '../src/server/services/health-coach/validate.js';
import type { CoachOutputDTO } from '../src/shared/types.js';

describe('Coach AI athlete identity prompts', () => {
  it('aclara que Petao es la app e incluye el nombre del usuario cuando se proporciona', () => {
    const identity = formatAthleteIdentity('Alex');
    expect(identity).toContain('Alex');
    expect(identity).toContain('"Petao" es el nombre de la aplicación, NO el del usuario');
    expect(identity).toContain('nunca "Petao"');
  });

  it('prohíbe llamar Petao al usuario cuando no hay nombre configurado', () => {
    const identityEmpty = formatAthleteIdentity(undefined);
    expect(identityEmpty).toContain('"Petao" es el nombre de la aplicación, NO el del usuario');
    expect(identityEmpty).toContain('nunca te dirijas al usuario llamándole "Petao"');

    const identityBlank = formatAthleteIdentity('   ');
    expect(identityBlank).toBe(identityEmpty);
  });

  it('incluye la identidad del usuario en getInvestigatorSystemPrompt', () => {
    const prompt = getInvestigatorSystemPrompt('day', 'overview', 'Alex');
    expect(prompt).toContain('de la app Petao (v2)');
    expect(prompt).toContain('Alex');
    expect(prompt).toContain('"Petao" es el nombre de la aplicación, NO el del usuario');
    expect(prompt).toContain('NO generes bloques JSON ni esquemas propios');
    expect(prompt).toContain('Calorías del reloj');
    expect(prompt).toContain('±15–25%');
    expect(prompt).not.toContain('Modo sin telemetría biométrica');
  });

  it('añade guía de modo sin telemetría biométrica cuando hasBiometrics es false', () => {
    const prompt = getInvestigatorSystemPrompt('day', 'overview', 'Alex', { hasBiometrics: false });
    expect(prompt).toContain('Modo sin telemetría biométrica');
    expect(prompt).toContain('NO te quejes de la ausencia de sueño/pasos/HRV');
  });

  it('prohíbe citas de evidencia en prosa y exige frases completas en getSynthesisFinalUserPrompt', () => {
    const synthPrompt = getSynthesisFinalUserPrompt(['day:2026-12-11', 'wakeup:2026-12-12']);
    expect(synthPrompt).toContain('nunca etiquetas telegráficas');
    expect(synthPrompt).toContain('NUNCA metas IDs internos de evidencia en el texto visible');
  });

  it('inyecta guía matinal del día del despertar cuando edition es morning y guía de cierre cuando es final', () => {
    const morningSystem = getInvestigatorSystemPrompt('day', 'overview', 'Alex', {
      edition: 'morning',
      rangeStart: '2026-12-12',
    });
    expect(morningSystem).toContain('Escala DIARIA MATINAL (2026-12-12)');
    expect(morningSystem).toContain('Edición matinal provisional');
    expect(morningSystem).not.toContain('Escala DIARIA (cierre del día)');

    const morningSynth = getSynthesisFinalUserPrompt(['day:2026-12-12'], {
      edition: 'morning',
    });
    expect(morningSynth).toContain('para **hoy**');

    const finalSystem = getInvestigatorSystemPrompt('day', 'overview', 'Alex', {
      edition: 'final',
      rangeStart: '2026-12-12',
    });
    expect(finalSystem).toContain('Escala DIARIA (cierre del día)');
    expect(finalSystem).not.toContain('Edición matinal provisional');
  });

  it('sanitizeCoachOutput limpia referencias inline y marcadores Markdown sueltos sin alterar cifras', () => {
    const raw: CoachOutputDTO = {
      titular: 'Recuperación tras escalada (day:2026-12-11).**',
      resumen: 'HRV en 82.1 ms y Readiness 50 (wakeup:2026-12-12).',
      logros: [
        {
          texto: 'Subida de HRV a 82.1 ms tras dormir 526 min (wakeup:2026-12-12).',
          metricas: ['HRV 82.1 ms'],
          evidenceRefs: ['wakeup:2026-12-12'],
        },
      ],
      alertas: [
        {
          texto: 'Desviación térmica de +0.44 °C al despertar [sig:nocturnal_strain].**',
          metricas: ['Temp +0.44 °C'],
          evidenceRefs: ['sig:nocturnal_strain'],
        },
      ],
      comparativa: [],
      diagnostico_cruzado: [
        {
          texto: 'La escalada de 86 min elevó el ACWR a 1.62 (sig:acwr_spike).',
          evidenceRefs: ['sig:acwr_spike'],
        },
      ],
      sugerencias: [
        {
          texto: 'Mantén un RIR alto (3-4)._ (Ref: wakeup:2026-12-12, sig:sleep_debt_high)',
        },
        {
          texto: 'Prioriza dormir al menos 7.5 h esta noche.**',
        },
      ],
      hipotesis_nuevas: [],
      hipotesis_revisadas: [],
    };

    const clean = sanitizeCoachOutput(raw);
    expect(clean.titular).toBe('Recuperación tras escalada.');
    expect(clean.resumen).toBe('HRV en 82.1 ms y Readiness 50.');
    expect(clean.logros[0]!.texto).toBe('Subida de HRV a 82.1 ms tras dormir 526 min.');
    expect(clean.alertas[0]!.texto).toBe('Desviación térmica de +0.44 °C al despertar.');
    expect(clean.diagnostico_cruzado![0]!.texto).toBe('La escalada de 86 min elevó el ACWR a 1.62.');
    expect(clean.sugerencias[0]!.texto).toBe('Mantén un RIR alto (3-4).');
    expect(clean.sugerencias[1]!.texto).toBe('Prioriza dormir al menos 7.5 h esta noche.');
  });
});
