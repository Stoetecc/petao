import { describe, expect, it } from 'vitest';
import { tokenizeInlineMarkdown } from '../src/client/lib/inline-markdown.js';

describe('tokenizeInlineMarkdown', () => {
  it('handles empty and plain text inputs', () => {
    expect(tokenizeInlineMarkdown('')).toEqual([]);
    expect(tokenizeInlineMarkdown('Sesión sólida de tren superior.')).toEqual([
      { type: 'text', text: 'Sesión sólida de tren superior.' },
    ]);
  });

  it('parses the exact debrief highlight strings from the user report', () => {
    expect(
      tokenizeInlineMarkdown(
        '**Volumen de trabajo:** Moviste un total de 5,217.5 kg en 50 minutos de ejecución enfocada.'
      )
    ).toEqual([
      { type: 'bold', text: 'Volumen de trabajo:' },
      { type: 'text', text: ' Moviste un total de 5,217.5 kg en 50 minutos de ejecución enfocada.' },
    ]);

    expect(
      tokenizeInlineMarkdown(
        '**Intensidad real:** Mantuviste un RIR (Repeticiones en Reserva) promedio de 1, lo que significa que estuviste trabajando muy cerca de tu límite máximo en cada serie.'
      )
    ).toEqual([
      { type: 'bold', text: 'Intensidad real:' },
      {
        type: 'text',
        text: ' Mantuviste un RIR (Repeticiones en Reserva) promedio de 1, lo que significa que estuviste trabajando muy cerca de tu límite máximo en cada serie.',
      },
    ]);

    expect(
      tokenizeInlineMarkdown(
        '**Eficiencia:** Completaste 13 series de calidad, demostrando un gran compromiso con la carga de la sesión (51.5).'
      )
    ).toEqual([
      { type: 'bold', text: 'Eficiencia:' },
      {
        type: 'text',
        text: ' Completaste 13 series de calidad, demostrando un gran compromiso con la carga de la sesión (51.5).',
      },
    ]);
  });

  it('parses multiple bold segments, trailing spaces inside bold, __bold__, *italic*, _italic_, ***bold_italic*** and `code`', () => {
    expect(
      tokenizeInlineMarkdown('**Carga:** 51.5 y **ACWR:** 1.36 en `post-workout`')
    ).toEqual([
      { type: 'bold', text: 'Carga:' },
      { type: 'text', text: ' 51.5 y ' },
      { type: 'bold', text: 'ACWR:' },
      { type: 'text', text: ' 1.36 en ' },
      { type: 'code', text: 'post-workout' },
    ]);

    expect(tokenizeInlineMarkdown('**Etiqueta: **texto')).toEqual([
      { type: 'bold', text: 'Etiqueta: ' },
      { type: 'text', text: 'texto' },
    ]);

    expect(
      tokenizeInlineMarkdown('__Fuerza__ con *control* y _ritmo_ en ***serie clave***')
    ).toEqual([
      { type: 'bold', text: 'Fuerza' },
      { type: 'text', text: ' con ' },
      { type: 'italic', text: 'control' },
      { type: 'text', text: ' y ' },
      { type: 'italic', text: 'ritmo' },
      { type: 'text', text: ' en ' },
      { type: 'bold_italic', text: 'serie clave' },
    ]);
  });

  it('ignores math, snake_case identifiers, empty/whitespace markers, unclosed markers and multiline spans', () => {
    const unchangedCases = [
      '3 * 4 * 5',
      '3 ** 2',
      '** **',
      '****',
      'indoor_climbing y health_coach_runs',
      '**texto sin cerrar',
      '**linea 1\nlinea 2**',
      '* item de lista',
    ];

    for (const sample of unchangedCases) {
      expect(tokenizeInlineMarkdown(sample)).toEqual([{ type: 'text', text: sample }]);
    }
  });
});
