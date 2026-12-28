import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import esJson from '../src/client/i18n/locales/es.json';
import enJson from '../src/client/i18n/locales/en.json';
import glossaryEsJson from '../src/client/i18n/locales/glossary.es.json';
import glossaryEnJson from '../src/client/i18n/locales/glossary.en.json';
import {
  exportTranslationsToCsv,
  extractPlaceholders,
  importTranslationsFromCsv,
} from '../scripts/i18n-csv.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('i18n dictionary parity & CSV workflow', () => {
  it('mantiene paridad exacta de claves y placeholders entre es.json y en.json', () => {
    const esKeys = Object.keys(esJson).sort();
    const enKeys = Object.keys(enJson).sort();

    expect(enKeys).toEqual(esKeys);

    const esDict = esJson as Record<string, string>;
    const enDict = enJson as Record<string, string>;

    for (const key of esKeys) {
      expect(esDict[key]!.trim().length, `es.${key} vacío`).toBeGreaterThan(0);
      expect(enDict[key]!.trim().length, `en.${key} vacío`).toBeGreaterThan(0);
      expect(extractPlaceholders(enDict[key]!), `placeholders distintos en ${key}`).toEqual(
        extractPlaceholders(esDict[key]!)
      );
    }
  });

  it('mantiene paridad exacta y campos no vacíos entre glossary.es.json y glossary.en.json', () => {
    const esKeys = Object.keys(glossaryEsJson).sort();
    const enKeys = Object.keys(glossaryEnJson).sort();
    expect(enKeys).toEqual(esKeys);
    expect(esKeys.length).toBeGreaterThanOrEqual(76);

    const esGloss = glossaryEsJson as Record<
      string,
      { id: string; title: string; category: string; description: string; howToRead?: string }
    >;
    const enGloss = glossaryEnJson as Record<
      string,
      { id: string; title: string; category: string; description: string; howToRead?: string }
    >;

    for (const id of esKeys) {
      const e = esGloss[id]!;
      const n = enGloss[id]!;
      expect(n.id, `id distinto en ${id}`).toBe(e.id);
      expect(n.title.trim().length, `glossary.en.${id}.title vacío`).toBeGreaterThan(0);
      expect(n.category.trim().length, `glossary.en.${id}.category vacío`).toBeGreaterThan(0);
      expect(n.description.trim().length, `glossary.en.${id}.description vacío`).toBeGreaterThan(0);
      if (e.howToRead) {
        expect((n.howToRead ?? '').trim().length, `glossary.en.${id}.howToRead vacío`).toBeGreaterThan(0);
      }
    }
  });

  it('exporta e importa CSV conservando Unicode, comillas y validando placeholders', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-i18n-csv-'));
    tempDirs.push(dir);

    const esFile = {
      'demo.greeting': 'Hola, {name} "campeón"',
      'demo.count': '{count} sesiones',
    };
    const enFile = {
      'demo.greeting': 'Hello, {name} "champ"',
      'demo.count': '{count} workouts',
    };

    fs.writeFileSync(path.join(dir, 'es.json'), JSON.stringify(esFile, null, 2), 'utf-8');
    fs.writeFileSync(path.join(dir, 'en.json'), JSON.stringify(enFile, null, 2), 'utf-8');

    const csvPath = path.join(dir, 'export.csv');
    const exp = exportTranslationsToCsv(csvPath, dir);
    expect(exp.count).toBe(2);

    const csvContent = fs.readFileSync(csvPath, 'utf-8');
    expect(csvContent.startsWith('\uFEFFfile,key,es,en,status')).toBe(true);

    // Edit valid row
    const edited = csvContent.replace('"{count} workouts"', '"{count} sessions"');
    const editedPath = path.join(dir, 'edited.csv');
    fs.writeFileSync(
      editedPath,
      edited === csvContent ? csvContent.replace('{count} workouts', '{count} sessions') : edited,
      'utf-8'
    );
    const imp = importTranslationsFromCsv(editedPath, dir);
    expect(imp.errors).toEqual([]);
    expect(imp.updated).toBe(1);

    const updatedEn = JSON.parse(fs.readFileSync(path.join(dir, 'en.json'), 'utf-8')) as Record<
      string,
      string
    >;
    expect(updatedEn['demo.count']).toBe('{count} sessions');

    // Reject missing placeholder
    const brokenCsv = 'file,key,es,en,status\nui,demo.greeting,"Hola, {name}","Hello friend",ok\n';
    const brokenPath = path.join(dir, 'broken.csv');
    fs.writeFileSync(brokenPath, brokenCsv, 'utf-8');
    const brokenRes = importTranslationsFromCsv(brokenPath, dir);
    expect(brokenRes.errors.length).toBeGreaterThan(0);
    expect(brokenRes.errors[0]).toContain('placeholders distintos');
  });
});
