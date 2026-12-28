import { describe, expect, it } from 'vitest';
import { LlmPriorityQueue } from '../src/server/services/health-coach/llm-queue.js';
import { flattenCoachOutputText } from '../src/server/services/health-coach/validate.js';
import type { CoachOutputDTO } from '../src/shared/types.js';

describe('Fase 4: LlmPriorityQueue y verificación numérica ampliada', () => {
  it('ejecuta tareas de forma secuencial priorizando interactive sobre background', async () => {
    const queue = new LlmPriorityQueue();
    const order: string[] = [];

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = queue.enqueue(
      async () => {
        order.push('bg-1-start');
        await firstGate;
        order.push('bg-1-end');
        return 'bg1';
      },
      { priority: 'background' }
    );

    const p2 = queue.enqueue(
      async () => {
        order.push('bg-2');
        return 'bg2';
      },
      { priority: 'background' }
    );

    const p3 = queue.enqueue(
      async () => {
        order.push('interactive-1');
        return 'int1';
      },
      { priority: 'interactive' }
    );

    releaseFirst();
    const results = await Promise.all([p1, p2, p3]);
    expect(results).toEqual(['bg1', 'bg2', 'int1']);
    expect(order).toEqual(['bg-1-start', 'bg-1-end', 'interactive-1', 'bg-2']);
  });

  it('cancela limpiamente una tarea en espera cuando AbortSignal se dispara', async () => {
    const queue = new LlmPriorityQueue();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const p1 = queue.enqueue(() => gate, { priority: 'background' });

    const ctrl = new AbortController();
    const p2 = queue.enqueue(async () => 'never', {
      priority: 'interactive',
      signal: ctrl.signal,
    });
    ctrl.abort(new Error('cliente desconectado'));
    await expect(p2).rejects.toThrow('cliente desconectado');

    release();
    await p1;
    expect(queue.pendingCount).toBe(0);
  });

  it('incluye sugerencias en flattenCoachOutputText para verificar también cifras recomendadas', () => {
    const out: CoachOutputDTO = {
      titular: 'Buen día',
      resumen: 'Dormiste 450 min',
      logros: [],
      alertas: [],
      comparativa: [],
      sugerencias: [{ texto: 'Intenta dormir 480 min esta noche' }],
      hipotesis_revisadas: [],
      hipotesis_nuevas: [],
    };
    expect(flattenCoachOutputText(out)).toContain('480 min');
  });
});
