import { describe, expect, it } from 'vitest';
import { changePasswordSchema, setupPasswordSchema, updateSettingsSchema } from '../src/shared/schemas.js';
import {
  HEVY_CUSTOM_EXERCISE_TYPES,
  HEVY_EQUIPMENT_CATEGORIES,
  HEVY_MUSCLE_GROUPS,
} from '../src/shared/hevy-constants.js';
import { createPetaoApp } from '../src/server/app.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'petao-p1-'));
}

describe('Fase 1: seguridad, caché SettingsService y constantes Hevy', () => {
  it('re-exporta las constantes Hevy sin depender de Zod en el módulo puro', () => {
    expect(HEVY_CUSTOM_EXERCISE_TYPES).toContain('weight_reps');
    expect(HEVY_EQUIPMENT_CATEGORIES).toContain('barbell');
    expect(HEVY_MUSCLE_GROUPS).toContain('chest');
  });

  it('exige mínimo 8 caracteres en setup y cambio de contraseña', () => {
    expect(setupPasswordSchema.safeParse({ password: '1234' }).success).toBe(false);
    expect(setupPasswordSchema.safeParse({ password: '12345678' }).success).toBe(true);
    expect(
      changePasswordSchema.safeParse({ currentPassword: 'old', newPassword: 'short' }).success
    ).toBe(false);
    expect(
      changePasswordSchema.safeParse({ currentPassword: 'old', newPassword: 'new-password-1' }).success
    ).toBe(true);
  });

  it('valida ntfyBaseUrl, ntfyClickUrl y trazaMusicBaseUrl con isSafeHttpBaseUrl', () => {
    expect(updateSettingsSchema.safeParse({ ntfyBaseUrl: 'http://169.254.169.254' }).success).toBe(false);
    expect(updateSettingsSchema.safeParse({ trazaMusicBaseUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(updateSettingsSchema.safeParse({ ntfyClickUrl: 'https://petao.example.com' }).success).toBe(true);
    expect(updateSettingsSchema.safeParse({ ntfyBaseUrl: '' }).success).toBe(true);
  });

  it('cachea SettingsService.getInternal() e invalida al actualizar', () => {
    const dir = makeTmpDir();
    const ctx = createPetaoApp({
      configOverrides: {
        dbPath: path.join(dir, 'petao.db'),
        backupsDir: path.join(dir, 'backups'),
        timeZone: 'Europe/Madrid',
      },
    });
    try {
      const s1 = ctx.settings.getInternal();
      const s2 = ctx.settings.getInternal();
      expect(s1).toBe(s2);
      expect(s1.reverseGeocodeEnabled).toBe(true);

      ctx.settings.update({ reverseGeocodeEnabled: false });
      const s3 = ctx.settings.getInternal();
      expect(s3).not.toBe(s1);
      expect(s3.reverseGeocodeEnabled).toBe(false);
    } finally {
      ctx.dbCtx.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
