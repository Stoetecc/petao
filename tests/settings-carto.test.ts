import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { SETTING_KEYS } from '../src/server/services/settings.js';

const tempDirs: string[] = [];

function createTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-carto-'));
  tempDirs.push(dir);
  return createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: '',
      isProduction: false,
    },
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('SettingsService CARTO API key', () => {
  it('stores, returns, trims, and clears cartoApiKey', () => {
    const ctx = createTestContext();
    try {
      expect(ctx.settings.getPublicSettings().cartoApiKey).toBe('');

      const updated = ctx.settings.update({ cartoApiKey: '  cb1_test_dummy_key_12345  ' });
      expect(updated.cartoApiKey).toBe('cb1_test_dummy_key_12345');
      expect(ctx.settings.getRaw(SETTING_KEYS.CARTO_API_KEY)).toBe('cb1_test_dummy_key_12345');
      expect(ctx.settings.getPublicSettings().cartoApiKey).toBe('cb1_test_dummy_key_12345');

      const clearedWithEmpty = ctx.settings.update({ cartoApiKey: '' });
      expect(clearedWithEmpty.cartoApiKey).toBe('');
      expect(ctx.settings.getRaw(SETTING_KEYS.CARTO_API_KEY)).toBe('');

      ctx.settings.update({ cartoApiKey: 'cb1_test_dummy_key_67890' });
      const clearedWithNull = ctx.settings.update({ cartoApiKey: null });
      expect(clearedWithNull.cartoApiKey).toBe('');
      expect(ctx.settings.getRaw(SETTING_KEYS.CARTO_API_KEY)).toBe('');
    } finally {
      ctx.dbCtx.close();
    }
  });
});
