import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MAX_PHYSICAL_LINES = 800;

/**
 * Excepciones naturales de infraestructura o catálogos declarativos puros.
 * Prohibido añadir ficheros de lógica de negocio, servicios, stores o UI aquí.
 */
const NATURAL_EXCEPTIONS = new Set<string>([
  'src/server/db/migrate.ts',
  'src/shared/exercise-library.ts',
]);

function collectSourceFiles(rootDir: string, acc: string[] = []): string[] {
  if (!fs.existsSync(rootDir)) return acc;
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'build', '.gradle'].includes(entry.name)) continue;
      collectSourceFiles(fullPath, acc);
    } else if (/\.(ts|tsx|kt)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      acc.push(fullPath);
    }
  }
  return acc;
}

describe('Codebase modularity guardian (<= 800 physical lines)', () => {
  it('mantiene todo fichero .ts/.tsx/.kt de src/, wear/, scripts/ y tests/time-machine/ en <= 800 líneas físicas', () => {
    const cwd = process.cwd();
    const files = [
      ...collectSourceFiles(path.join(cwd, 'src')),
      ...collectSourceFiles(path.join(cwd, 'wear')),
      ...collectSourceFiles(path.join(cwd, 'scripts')),
      ...collectSourceFiles(path.join(cwd, 'tests', 'time-machine')),
    ];
    const oversized: string[] = [];

    for (const absPath of files) {
      const relPath = path.relative(cwd, absPath).replace(/\\/g, '/');
      if (NATURAL_EXCEPTIONS.has(relPath)) continue;
      const lines = fs.readFileSync(absPath, 'utf-8').split(/\r?\n/).length;
      if (lines > MAX_PHYSICAL_LINES) {
        oversized.push(`${relPath}: ${lines} líneas (> ${MAX_PHYSICAL_LINES})`);
      }
    }

    expect(
      oversized,
      `Ficheros por encima del límite de modularidad de AGENTS.md:\n${oversized.join('\n')}`
    ).toEqual([]);
  });
});
