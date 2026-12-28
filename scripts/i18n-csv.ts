import fs from 'node:fs';
import path from 'node:path';

export interface CsvTranslationRow {
  file: string;
  key: string;
  es: string;
  en: string;
  status: 'ok' | 'missing' | 'same_as_es';
}

const DEFAULT_LOCALE_DIR = path.resolve(process.cwd(), 'src/client/i18n/locales');
const DEFAULT_EXPORT_PATH = path.resolve(process.cwd(), 'i18n-translations.csv');

const FILE_PAIRS: ReadonlyArray<{ name: string; es: string; en: string }> = [
  { name: 'ui', es: 'es.json', en: 'en.json' },
  { name: 'glossary', es: 'glossary.es.json', en: 'glossary.en.json' },
];

export function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{(\w+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

export function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function parseCsv(content: string): string[][] {
  const text = content.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

export function buildCsvRows(localeDir = DEFAULT_LOCALE_DIR): CsvTranslationRow[] {
  const rows: CsvTranslationRow[] = [];

  for (const pair of FILE_PAIRS) {
    const esPath = path.join(localeDir, pair.es);
    const enPath = path.join(localeDir, pair.en);
    if (!fs.existsSync(esPath)) continue;

    const esDict = JSON.parse(fs.readFileSync(esPath, 'utf-8')) as Record<string, string>;
    const enDict = fs.existsSync(enPath)
      ? (JSON.parse(fs.readFileSync(enPath, 'utf-8')) as Record<string, string>)
      : {};

    const keys = Object.keys(esDict).sort();
    for (const key of keys) {
      const esVal = esDict[key] ?? '';
      const enVal = enDict[key] ?? '';
      const status: CsvTranslationRow['status'] =
        enVal.trim() === '' ? 'missing' : enVal === esVal ? 'same_as_es' : 'ok';
      rows.push({ file: pair.name, key, es: esVal, en: enVal, status });
    }
  }

  return rows;
}

export function exportTranslationsToCsv(
  outPath = DEFAULT_EXPORT_PATH,
  localeDir = DEFAULT_LOCALE_DIR
): { count: number; outPath: string } {
  const rows = buildCsvRows(localeDir);
  const lines = ['file,key,es,en,status'];
  for (const r of rows) {
    lines.push(
      [r.file, r.key, r.es, r.en, r.status].map((c) => escapeCsvCell(c)).join(',')
    );
  }
  // BOM UTF-8 para apertura directa en Excel / LibreOffice / Google Sheets
  fs.writeFileSync(outPath, `\uFEFF${lines.join('\r\n')}\r\n`, 'utf-8');
  return { count: rows.length, outPath };
}

export function importTranslationsFromCsv(
  csvPath = DEFAULT_EXPORT_PATH,
  localeDir = DEFAULT_LOCALE_DIR
): { updated: number; errors: string[] } {
  if (!fs.existsSync(csvPath)) {
    throw new Error(`No se encontró el CSV: ${csvPath}`);
  }
  const raw = fs.readFileSync(csvPath, 'utf-8');
  const matrix = parseCsv(raw);
  if (matrix.length < 2) {
    throw new Error('El CSV está vacío o no contiene filas de datos.');
  }

  const header = matrix[0]!.map((h) => h.trim().toLowerCase());
  const fileIdx = header.indexOf('file');
  const keyIdx = header.indexOf('key');
  const enIdx = header.indexOf('en');
  if (fileIdx === -1 || keyIdx === -1 || enIdx === -1) {
    throw new Error('El CSV debe incluir las columnas: file, key, en');
  }

  const updatesByFile = new Map<string, Map<string, string>>();
  for (let i = 1; i < matrix.length; i += 1) {
    const row = matrix[i]!;
    const file = (row[fileIdx] ?? '').trim();
    const key = (row[keyIdx] ?? '').trim();
    const en = row[enIdx] ?? '';
    if (!file || !key) continue;
    let map = updatesByFile.get(file);
    if (!map) {
      map = new Map<string, string>();
      updatesByFile.set(file, map);
    }
    map.set(key, en);
  }

  const errors: string[] = [];
  let updated = 0;

  for (const pair of FILE_PAIRS) {
    const updates = updatesByFile.get(pair.name);
    if (!updates || updates.size === 0) continue;

    const esPath = path.join(localeDir, pair.es);
    const enPath = path.join(localeDir, pair.en);
    if (!fs.existsSync(esPath)) continue;

    const esDict = JSON.parse(fs.readFileSync(esPath, 'utf-8')) as Record<string, string>;
    const existingEn = fs.existsSync(enPath)
      ? (JSON.parse(fs.readFileSync(enPath, 'utf-8')) as Record<string, string>)
      : {};

    const nextEn: Record<string, string> = {};
    for (const key of Object.keys(esDict)) {
      const esVal = esDict[key] ?? '';
      const candidate = updates.has(key) ? updates.get(key)! : (existingEn[key] ?? '');
      if (candidate.trim() === '') {
        errors.push(`[${pair.name}] ${key}: traducción vacía`);
        nextEn[key] = existingEn[key] ?? '';
        continue;
      }

      const esPlaceholders = extractPlaceholders(esVal);
      const enPlaceholders = extractPlaceholders(candidate);
      if (esPlaceholders.join(',') !== enPlaceholders.join(',')) {
        errors.push(
          `[${pair.name}] ${key}: placeholders distintos (esperado [${esPlaceholders.join(', ')}], recibido [${enPlaceholders.join(', ')}])`
        );
        nextEn[key] = existingEn[key] ?? '';
        continue;
      }

      if (existingEn[key] !== candidate) {
        updated += 1;
      }
      nextEn[key] = candidate;
    }

    if (errors.length === 0) {
      fs.writeFileSync(enPath, `${JSON.stringify(nextEn, null, 2)}\n`, 'utf-8');
    }
  }

  return { updated, errors };
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry).endsWith(path.join('scripts', 'i18n-csv.ts'));
}

if (isMainModule()) {
  const command = process.argv[2];
  const fileArg = process.argv[3];

  if (command === 'export') {
    const res = exportTranslationsToCsv(fileArg ? path.resolve(fileArg) : DEFAULT_EXPORT_PATH);
    console.log(`Exportadas ${res.count} claves a ${res.outPath}`);
  } else if (command === 'import') {
    const res = importTranslationsFromCsv(fileArg ? path.resolve(fileArg) : DEFAULT_EXPORT_PATH);
    if (res.errors.length > 0) {
      console.error('Importación abortada por errores:');
      for (const err of res.errors) console.error(`  - ${err}`);
      process.exit(1);
    }
    console.log(`Importación completada (${res.updated} claves actualizadas).`);
  } else {
    console.error('Uso: tsx scripts/i18n-csv.ts <export|import> [ruta.csv]');
    process.exit(1);
  }
}
