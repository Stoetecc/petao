import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cronMock = vi.hoisted(() => {
  const scheduled: Array<{
    expression: string;
    handler: () => Promise<void> | void;
    options?: { timezone?: string };
    stop: ReturnType<typeof vi.fn>;
  }> = [];

  return {
    scheduled,
    schedule: vi.fn(
      (
        expression: string,
        handler: () => Promise<void> | void,
        options?: { timezone?: string }
      ) => {
        const stop = vi.fn();
        scheduled.push({ expression, handler, options, stop });
        return { stop };
      }
    ),
  };
});

vi.mock('node-cron', () => ({
  default: {
    schedule: cronMock.schedule,
  },
}));

import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { SchedulerService } from '../src/server/jobs/scheduler.js';
import type { BackupService } from '../src/server/services/backup.js';
import type { GoogleHealthService } from '../src/server/services/google-health.js';
import type { HealthCoachService } from '../src/server/services/health-coach/service.js';
import type { NtfyService } from '../src/server/services/ntfy.js';
import type { PerimeterReminderService } from '../src/server/services/perimeter-reminder.js';
import type { SettingsService } from '../src/server/services/settings.js';
import type { SyncStateManager } from '../src/server/services/sync-state.js';
import type { WrappedService } from '../src/server/services/wrapped.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

describe('SchedulerService', () => {
  beforeEach(() => {
    cronMock.scheduled.length = 0;
    cronMock.schedule.mockClear();
  });

  afterEach(() => {
    while (contexts.length > 0) {
      try {
        contexts.pop()!.dbCtx.close();
      } catch {
        // ignore
      }
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('programa solo backup diario cuando no hay servicios opcionales y detiene tareas en stop()', async () => {
    const createBackup = vi.fn().mockResolvedValue({
      filename: 'petao-20261212-040000.db',
      sizeBytes: 1024,
      createdAt: 1,
    });
    const scheduler = new SchedulerService(
      { getInternal: () => ({}) } as unknown as SettingsService,
      { isRunning: () => false } as unknown as SyncStateManager,
      { createBackup } as unknown as BackupService,
      'Europe/Madrid'
    );

    scheduler.start();
    expect(cronMock.scheduled).toHaveLength(1);
    expect(cronMock.scheduled[0]?.expression).toBe('0 4 * * *');
    expect(cronMock.scheduled[0]?.options).toEqual({ timezone: 'Europe/Madrid' });

    await cronMock.scheduled[0]!.handler();
    expect(createBackup).toHaveBeenCalledWith(10);

    // Tolerates errors inside backup job without throwing unhandled rejection
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    createBackup.mockRejectedValueOnce(new Error('disk full'));
    await expect(cronMock.scheduled[0]!.handler()).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();

    const stopFn = cronMock.scheduled[0]!.stop;
    await scheduler.stop();
    expect(stopFn).toHaveBeenCalledTimes(1);
    // Calling stop() a second time is a safe no-op
    await scheduler.stop();
    expect(stopFn).toHaveBeenCalledTimes(1);
  });

  it('programa sync horario de Google Health y chequeo de Health Coach', async () => {
    let cfgState = {
      healthModuleEnabled: true,
      googleHealthAccessToken: null as string | null,
      googleHealthRefreshToken: null as string | null,
    };
    let isSyncRunning = false;

    const createBackup = vi.fn().mockResolvedValue(undefined);
    const syncGoogleHealth = vi.fn().mockResolvedValue(undefined);
    const checkWakeupAndRun = vi.fn().mockResolvedValue(undefined);
    const checkEveningAndRun = vi.fn().mockResolvedValue(undefined);

    const scheduler = new SchedulerService(
      { getInternal: () => cfgState } as unknown as SettingsService,
      { isRunning: () => isSyncRunning } as unknown as SyncStateManager,
      { createBackup } as unknown as BackupService,
      'Europe/Madrid',
      { syncGoogleHealth } as unknown as GoogleHealthService,
      { checkWakeupAndRun, checkEveningAndRun } as unknown as HealthCoachService
    );

    scheduler.start();
    expect(cronMock.scheduled.map((t) => t.expression)).toEqual([
      '0 4 * * *',
      '0 * * * *',
      '2,17,32,47 * * * *',
    ]);
    for (const task of cronMock.scheduled) {
      expect(task.options).toEqual({ timezone: 'Europe/Madrid' });
    }

    const hourlyTask = cronMock.scheduled[1]!;
    const coachTask = cronMock.scheduled[2]!;

    // 1. Without OAuth tokens, Google Health job skips sync
    await hourlyTask.handler();
    expect(syncGoogleHealth).not.toHaveBeenCalled();

    // 1b. With token but healthModuleEnabled = false, Google Health job skips sync
    cfgState = {
      healthModuleEnabled: false,
      googleHealthAccessToken: 'tok',
      googleHealthRefreshToken: 'ref',
    };
    await hourlyTask.handler();
    expect(syncGoogleHealth).not.toHaveBeenCalled();

    // 2. With token, healthModuleEnabled = true and active sync lock, skip sync
    cfgState = {
      healthModuleEnabled: true,
      googleHealthAccessToken: 'tok',
      googleHealthRefreshToken: null,
    };
    isSyncRunning = true;
    await hourlyTask.handler();
    expect(syncGoogleHealth).not.toHaveBeenCalled();

    // 3. With token and idle lock -> hourly runs 7d
    isSyncRunning = false;
    await hourlyTask.handler();
    expect(syncGoogleHealth).toHaveBeenLastCalledWith({ days: 7 });

    // 4. Error in Google Health sync is caught
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    syncGoogleHealth.mockRejectedValueOnce(new Error('network timeout'));
    await expect(hourlyTask.handler()).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalled();

    // 5. Health Coach checkWakeupAndRun and checkEveningAndRun execute and catch errors
    await coachTask.handler();
    expect(checkWakeupAndRun).toHaveBeenCalledTimes(1);
    expect(checkEveningAndRun).toHaveBeenCalledTimes(1);

    checkWakeupAndRun.mockRejectedValueOnce(new Error('lm studio down'));
    checkEveningAndRun.mockRejectedValueOnce(new Error('evening llm down'));
    await expect(coachTask.handler()).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalledTimes(3);
    errSpy.mockRestore();

    await scheduler.stop();
    for (const task of cronMock.scheduled) {
      expect(task.stop).toHaveBeenCalledTimes(1);
    }
  });

  it('start() es idempotente y evita solapar ejecuciones concurrentes de la misma tarea', async () => {
    let releaseBackup!: () => void;
    const createBackup = vi.fn(
      () =>
        new Promise<{ filename: string; sizeBytes: number; createdAt: number }>((resolve) => {
          releaseBackup = () =>
            resolve({ filename: 'petao-20261212-040000.db', sizeBytes: 128, createdAt: 1 });
        })
    );

    const scheduler = new SchedulerService(
      { getInternal: () => ({}) } as unknown as SettingsService,
      { isRunning: () => false } as unknown as SyncStateManager,
      { createBackup } as unknown as BackupService,
      'Europe/Madrid'
    );

    scheduler.start();
    scheduler.start();
    expect(cronMock.scheduled).toHaveLength(1);

    const backupHandler = cronMock.scheduled[0]!.handler;
    const p1 = backupHandler();
    const p2 = backupHandler();
    expect(createBackup).toHaveBeenCalledTimes(1);

    releaseBackup();
    await Promise.all([p1, p2]);
    await scheduler.stop();
  });

  it('stop() drena tareas en curso, bloquea nuevos ticks y respeta drainTimeoutMs', async () => {
    let releaseTask!: () => void;
    const createBackup = vi.fn(
      () =>
        new Promise<{ filename: string; sizeBytes: number; createdAt: number }>((resolve) => {
          releaseTask = () =>
            resolve({ filename: 'petao-20261212-040000.db', sizeBytes: 128, createdAt: 1 });
        })
    );

    const scheduler = new SchedulerService(
      { getInternal: () => ({}) } as unknown as SettingsService,
      { isRunning: () => false } as unknown as SyncStateManager,
      { createBackup } as unknown as BackupService,
      'Europe/Madrid'
    );

    scheduler.start();
    const handler = cronMock.scheduled[0]!.handler;
    const inFlightPromise = handler();

    let stopResolved = false;
    const stopPromise = scheduler.stop(1_000).then(() => {
      stopResolved = true;
    });

    await Promise.resolve();
    expect(stopResolved).toBe(false);

    // Nuevo tick tras stop() queda bloqueado
    await handler();
    expect(createBackup).toHaveBeenCalledTimes(1);

    releaseTask();
    await stopPromise;
    await inFlightPromise;
    expect(stopResolved).toBe(true);

    // Caso timeout en stop() cuando una tarea queda colgada
    const hungScheduler = new SchedulerService(
      { getInternal: () => ({}) } as unknown as SettingsService,
      { isRunning: () => false } as unknown as SyncStateManager,
      {
        createBackup: () => new Promise(() => {}),
      } as unknown as BackupService,
      'Europe/Madrid'
    );
    cronMock.scheduled.length = 0;
    hungScheduler.start();
    void cronMock.scheduled[0]!.handler();

    await expect(hungScheduler.stop(25)).resolves.toBeUndefined();
  });

  it('envía alertas ntfy en fallos críticos con cooldown y las omite si ntfyEnabled=false', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let ntfyEnabled = true;
      const ntfySend = vi.fn().mockResolvedValue({ ok: true, baseUrl: 'http://ntfy', topic: 't' });
      const createBackup = vi.fn().mockRejectedValue(new Error('Fallo de disco'));
      const syncGoogleHealth = vi.fn().mockRejectedValue(new Error('OAuth expirado'));

      const scheduler = new SchedulerService(
        {
          getInternal: () => ({
            healthModuleEnabled: true,
            ntfyEnabled,
            googleHealthAccessToken: 'tok',
            googleHealthRefreshToken: 'ref',
          }),
        } as unknown as SettingsService,
        { isRunning: () => false } as unknown as SyncStateManager,
        { createBackup } as unknown as BackupService,
        'Europe/Madrid',
        { syncGoogleHealth } as unknown as GoogleHealthService,
        undefined,
        { send: ntfySend } as unknown as NtfyService,
        60_000
      );

      scheduler.start();
      const backupHandler = cronMock.scheduled[0]!.handler;
      const ghHandler = cronMock.scheduled[1]!.handler;

      await backupHandler();
      expect(ntfySend).toHaveBeenCalledTimes(1);
      expect(ntfySend.mock.calls[0]![0]).toMatchObject({
        title: 'Error en backup automático de Petao',
        message: 'Fallo de disco',
      });

      // Segundo fallo inmediato dentro del cooldown no vuelve a enviar
      await backupHandler();
      expect(ntfySend).toHaveBeenCalledTimes(1);

      // Otro tipo de fallo (google_health) sí envía su propia alerta
      await ghHandler();
      expect(ntfySend).toHaveBeenCalledTimes(2);
      expect(ntfySend.mock.calls[1]![0]).toMatchObject({
        title: 'Error sincronizando Google Health',
        message: 'OAuth expirado',
      });

      // Si ntfyEnabled=false no envía
      ntfyEnabled = false;
      const schedulerDisabled = new SchedulerService(
        { getInternal: () => ({ ntfyEnabled: false }) } as unknown as SettingsService,
        { isRunning: () => false } as unknown as SyncStateManager,
        { createBackup } as unknown as BackupService,
        'Europe/Madrid',
        undefined,
        undefined,
        { send: ntfySend } as unknown as NtfyService,
        0
      );
      cronMock.scheduled.length = 0;
      schedulerDisabled.start();
      await cronMock.scheduled[0]!.handler();
      expect(ntfySend).toHaveBeenCalledTimes(2);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('GoogleHealthService.syncGoogleHealth no lanza errores de SQLite cerrado si dbCtx se cierra en vuelo', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-gh-close-'));
    tempDirs.push(dir);

    let ctx!: PetaoContext;
    const mockFetch: typeof fetch = async () => {
      // Simular cierre de SQLite a mitad de la primera petición remota
      ctx.dbCtx.close();
      return new Response(JSON.stringify({ dataPoints: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    ctx = createPetaoApp({
      configOverrides: {
        dataDir: dir,
        backupsDir: path.join(dir, 'backups'),
        dbPath: path.join(dir, 'petao.db'),
        initialPassword: 'test-password',
        isProduction: false,
      },
      fetchImpl: mockFetch,
    });
    contexts.push(ctx);

    ctx.settings.saveGoogleHealthTokens({
      accessToken: 'valid-token',
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    });

    const res = await ctx.googleHealth.syncGoogleHealth({ days: 1 });
    expect(res.warnings).toContain('Base de datos cerrada');
  });

  it('programa recordatorio de perímetros cada 5 min en Europe/Madrid y captura errores', async () => {
    const createBackup = vi.fn().mockResolvedValue(undefined);
    const checkAndNotify = vi.fn().mockResolvedValue({ sent: null, reason: 'not_due', targetDateIso: null });

    const scheduler = new SchedulerService(
      { getInternal: () => ({}) } as unknown as SettingsService,
      { isRunning: () => false } as unknown as SyncStateManager,
      { createBackup } as unknown as BackupService,
      'Europe/Madrid',
      undefined,
      undefined,
      undefined,
      undefined,
      { checkAndNotify } as unknown as PerimeterReminderService
    );

    scheduler.start();
    expect(cronMock.scheduled.map((t) => t.expression)).toEqual(['0 4 * * *', '*/5 * * * *']);
    expect(cronMock.scheduled[1]?.options).toEqual({ timezone: 'Europe/Madrid' });

    await cronMock.scheduled[1]!.handler();
    expect(checkAndNotify).toHaveBeenCalledTimes(1);

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    checkAndNotify.mockRejectedValueOnce(new Error('ntfy offline'));
    await expect(cronMock.scheduled[1]!.handler()).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();

    await scheduler.stop();
  });

  it('programa trigger de Petao Wrapped del 1 al 7 de enero en Europe/Madrid y captura errores', async () => {
    let releaseWrapped!: () => void;
    const checkNewYearTriggerAndNotify = vi.fn(
      () =>
        new Promise<{ triggered: boolean; year?: number; notified?: boolean }>((resolve) => {
          releaseWrapped = () => resolve({ triggered: true, year: 2026, notified: true });
        })
    );

    const scheduler = new SchedulerService(
      { getInternal: () => ({}) } as unknown as SettingsService,
      { isRunning: () => false } as unknown as SyncStateManager,
      { createBackup: vi.fn().mockResolvedValue(undefined) } as unknown as BackupService,
      'Europe/Madrid',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { checkNewYearTriggerAndNotify } as unknown as WrappedService
    );

    scheduler.start();
    expect(cronMock.scheduled.map((t) => t.expression)).toEqual(['0 4 * * *', '5 9-23 1-7 1 *']);
    expect(cronMock.scheduled[1]?.options).toEqual({ timezone: 'Europe/Madrid' });

    const handler = cronMock.scheduled[1]!.handler;
    const p1 = handler();
    const p2 = handler();
    expect(checkNewYearTriggerAndNotify).toHaveBeenCalledTimes(1);
    releaseWrapped();
    await Promise.all([p1, p2]);

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    checkNewYearTriggerAndNotify.mockRejectedValueOnce(new Error('wrapped error'));
    await expect(handler()).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();

    await scheduler.stop();
  });
});
