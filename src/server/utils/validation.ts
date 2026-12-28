import { zValidator } from '@hono/zod-validator';
import type { ZodType } from 'zod';

/**
 * Envuelve `zValidator('json', schema)` devolviendo un error JSON uniforme en español (`{ error: string }`)
 * en lugar de serializar un objeto `ZodError` crudo.
 */
export function zJsonValidator<T extends ZodType>(schema: T) {
  return zValidator('json', schema, (result, c) => {
    if (!result.success) {
      const firstIssue = result.error.issues[0];
      const msg = firstIssue?.message?.trim() || 'Datos de entrada inválidos';
      return c.json({ error: msg }, 400);
    }
    return undefined;
  });
}

/**
 * Parsea un parámetro query entero acotado, devolviendo `fallback` ante valores vacíos, `NaN` o no finitos.
 */
export function parseQueryInt(
  raw: string | undefined,
  fallback: number,
  min = 0,
  max = 100_000
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
