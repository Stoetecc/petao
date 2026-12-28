/**
 * Parsea el año del heatmap guardado (`null` representa el rango móvil `365d`).
 */
export function parseHeatmapYear(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '365d' || trimmed === 'null') return null;
  if (!/^\d{4}$/.test(trimmed)) return null;
  const year = Number(trimmed);
  return year >= 2000 && year <= 2100 ? year : null;
}

/**
 * Serializa el año seleccionado del heatmap para almacenamiento local.
 */
export function serializeHeatmapYear(year: number | null): string {
  return year === null ? '365d' : String(year);
}
