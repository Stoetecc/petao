import cron, { type ScheduledTask } from 'node-cron';
import type { SyncStateManager } from '../services/sync-state.js';
import type { SettingsService } from '../services/settings.js';
import type { BackupService } from '../services/backup.js';
import type { GoogleHealthService } from '../services/google-health.js';
import type { HealthCoachService } from '../services/health-coach/service.js';
import type { NtfyService } from '../services/ntfy.js';
import type { PerimeterReminderService } from '../services/perimeter-reminder.js';
import type { WrappedService } from '../services/wrapped.js';

const DEFAULT_ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const DEFAULT_STOP_DRAIN_TIMEOUT_MS = 4_000;

export class SchedulerService {
  private tasks: ScheduledTask[] = [];
  private stopped = false;
  private readonly runningJobs = new Set<string>();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly lastAlertAt = new Map<string, number>();

  constructor(
    private readonly settings: SettingsService,
    private readonly syncState: SyncStateManager,
    private readonly backups: BackupService,
    private readonly timeZone: string,
    private readonly googleHealth?: GoogleHealthService,
    private readonly healthCoach?: HealthCoachService,
    private readonly ntfy?: NtfyService,
    private readonly alertCooldownMs = DEFAULT_ALERT_COOLDOWN_MS,
    private readonly perimeterReminder?: PerimeterReminderService,
    private readonly wrapped?: WrappedService
  ) {}

  private runTracked(jobKey: string, fn: () => Promise<void>): Promise<void> {
    if (this.stopped || this.runningJobs.has(jobKey)) {
      return Promise.resolve();
    }
    this.runningJobs.add(jobKey);
    let taskPromise!: Promise<void>;
    taskPromise = (async () => {
      try {
        await fn();
      } finally {
        this.runningJobs.delete(jobKey);
        this.inFlight.delete(taskPromise);
      }
    })();
    this.inFlight.add(taskPromise);
    return taskPromise;
  }

  private async notifyCriticalFailure(alertKey: string, title: string, err: unknown): Promise<void> {
    if (!this.ntfy || this.stopped) return;

    let ntfyEnabled = false;
    try {
      ntfyEnabled = Boolean(this.settings.getInternal().ntfyEnabled);
    } catch {
      return;
    }
    if (!ntfyEnabled) return;

    const now = Date.now();
    const prev = this.lastAlertAt.get(alertKey) ?? 0;
    if (prev > 0 && now - prev < this.alertCooldownMs) {
      return;
    }
    this.lastAlertAt.set(alertKey, now);

    const detail = err instanceof Error ? err.message : String(err);
    try {
      await this.ntfy.send({
        title,
        message: detail || 'Error inesperado en tarea programada',
        priority: 4,
        tags: ['warning', 'rotating_light'],
      });
    } catch (notifyErr) {
      console.error('[Scheduler] Error enviando alerta ntfy:', notifyErr);
    }
  }

  start(): void {
    if (this.tasks.length > 0) return;
    this.stopped = false;

    // Daily automatic SQLite hot backup at 04:00 (config.timeZone)
    const backupTask = cron.schedule(
      '0 4 * * *',
      () =>
        this.runTracked('backup', async () => {
          try {
            if (typeof this.backups.pruneDatabaseTables === 'function') {
              this.backups.pruneDatabaseTables();
            }
            await this.backups.createBackup(10);
            if (typeof this.backups.pruneTempFiles === 'function') {
              await this.backups.pruneTempFiles();
            }
          } catch (err) {
            console.error('[Scheduler] Error backup automático:', err);
            await this.notifyCriticalFailure('backup', 'Error en backup automático de Petao', err);
          }
        }),
      { timezone: this.timeZone }
    );
    this.tasks.push(backupTask);

    // Sync Google Health (optional wearable sync) once per hour on the hour (staggered 2 min before coachTask)
    if (this.googleHealth) {
      const ghService = this.googleHealth;
      const runGhSync = (days: number) =>
        this.runTracked('google_health', async () => {
          const cfg = this.settings.getInternal();
          if (
            !cfg.healthModuleEnabled ||
            (!cfg.googleHealthRefreshToken && !cfg.googleHealthAccessToken) ||
            this.syncState.isRunning('google_health')
          ) {
            return;
          }
          try {
            await ghService.syncGoogleHealth({ days });
          } catch (err) {
            console.error('[Scheduler] Error sync Google Health:', err);
            await this.notifyCriticalFailure(
              'google_health',
              'Error sincronizando Google Health',
              err
            );
          }
        });

      const healthTask = cron.schedule(
        '0 * * * *',
        () => runGhSync(7),
        { timezone: this.timeZone }
      );
      this.tasks.push(healthTask);
    }

    // Wakeup-driven & fallback Health Coach check every 15 minutes (staggered 2 min after hourly sync)
    if (this.healthCoach) {
      const coachService = this.healthCoach;
      const coachTask = cron.schedule(
        '2,17,32,47 * * * *',
        () =>
          this.runTracked('health_coach', async () => {
            try {
              await coachService.checkWakeupAndRun();
            } catch (err) {
              console.error('[Scheduler] Error entrenador de salud:', err);
            }
            try {
              await coachService.checkEveningAndRun?.();
            } catch (err) {
              console.error('[Scheduler] Error informe nocturno:', err);
            }
          }),
        { timezone: this.timeZone }
      );
      this.tasks.push(coachTask);
    }

    // Body perimeter reminder check every 5 minutes (eve & day notifications via ntfy)
    if (this.perimeterReminder) {
      const reminderService = this.perimeterReminder;
      const perimeterTask = cron.schedule(
        '*/5 * * * *',
        () =>
          this.runTracked('perimeter_reminder', async () => {
            try {
              await reminderService.checkAndNotify();
            } catch (err) {
              console.error('[Scheduler] Error recordatorio de perímetros:', err);
            }
          }),
        { timezone: this.timeZone }
      );
      this.tasks.push(perimeterTask);
    }

    // Annual Wrapped generation & Jan 1–7 notification (retries hourly 09:00-23:00 on Jan 1–7)
    if (this.wrapped) {
      const wrappedService = this.wrapped;
      const wrappedTask = cron.schedule(
        '5 9-23 1-7 1 *',
        () =>
          this.runTracked('annual_wrapped', async () => {
            try {
              await wrappedService.checkNewYearTriggerAndNotify();
            } catch (err) {
              console.error('[Scheduler] Error generando Wrapped anual:', err);
            }
          }),
        { timezone: this.timeZone }
      );
      this.tasks.push(wrappedTask);
    }
  }

  async stop(drainTimeoutMs = DEFAULT_STOP_DRAIN_TIMEOUT_MS): Promise<void> {
    this.stopped = true;
    for (const t of this.tasks) {
      t.stop();
    }
    this.tasks = [];

    if (this.inFlight.size === 0) {
      return;
    }

    const pending = Promise.allSettled(Array.from(this.inFlight));
    if (drainTimeoutMs <= 0) {
      await pending;
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        pending,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, drainTimeoutMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
}
