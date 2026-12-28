import { desc, eq } from 'drizzle-orm';
import type { DrizzleDb } from '../db/index.js';
import { syncRuns } from '../db/schema.js';
import type { SyncProviderStateDTO, SyncStatusDTO } from '../../shared/types.js';
import { nowUnix } from '../utils/time.js';

export type SyncProvider = 'google_health';
const RESTART_ABORT_MESSAGE = 'Interrumpido por reinicio del servidor';

function defaultState(provider: SyncProvider): SyncProviderStateDTO {
  return {
    provider,
    status: 'idle',
    processed: 0,
    total: null,
    message: 'Sin sincronizaciones recientes',
    startedAt: null,
    finishedAt: null,
  };
}

export class SyncStateManager {
  private states: Record<SyncProvider, SyncProviderStateDTO>;
  private activeRunIds: Partial<Record<SyncProvider, number>> = {};

  constructor(private readonly db: DrizzleDb) {
    // Limpiar ejecuciones huérfanas que quedaron en 'running' antes de un reinicio/caída
    this.db
      .update(syncRuns)
      .set({
        status: 'error',
        message: RESTART_ABORT_MESSAGE,
        finishedAt: nowUnix(),
      })
      .where(eq(syncRuns.status, 'running'))
      .run();

    this.states = {
      google_health: this.loadLastRun('google_health'),
    };
  }

  private loadLastRun(provider: SyncProvider): SyncProviderStateDTO {
    const row = this.db
      .select()
      .from(syncRuns)
      .where(eq(syncRuns.provider, provider))
      .orderBy(desc(syncRuns.id))
      .limit(1)
      .get();

    if (!row) return defaultState(provider);
    const status = row.status === 'running' ? 'error' : (row.status as SyncProviderStateDTO['status']);
    return {
      provider,
      status,
      processed: row.processed,
      total: row.total ?? null,
      message: row.status === 'running' ? RESTART_ABORT_MESSAGE : row.message,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt ?? null,
    };
  }

  private static readonly RUNNING_TTL_SECONDS = 20 * 60;

  isRunning(provider: SyncProvider): boolean {
    const cur = this.states[provider];
    if (cur.status !== 'running') return false;
    if (cur.startedAt != null && nowUnix() - cur.startedAt > SyncStateManager.RUNNING_TTL_SECONDS) {
      this.finishRun(
        provider,
        'error',
        cur.processed,
        cur.total,
        'Sincronización expirada por timeout'
      );
      return false;
    }
    return true;
  }

  startRun(provider: SyncProvider, message: string, total: number | null = null): void {
    if (this.activeRunIds[provider]) {
      const cur = this.states[provider];
      this.finishRun(
        provider,
        'error',
        cur.processed,
        cur.total,
        'Reemplazada por nueva sincronización'
      );
    }
    const startedAt = nowUnix();
    const res = this.db
      .insert(syncRuns)
      .values({
        provider,
        status: 'running',
        processed: 0,
        total,
        message,
        startedAt,
      })
      .run();

    this.activeRunIds[provider] = Number(res.lastInsertRowid);
    this.states[provider] = {
      provider,
      status: 'running',
      processed: 0,
      total,
      message,
      startedAt,
      finishedAt: null,
    };
  }

  updateProgress(provider: SyncProvider, processed: number, total: number | null, message: string): void {
    const cur = this.states[provider];
    this.states[provider] = {
      ...cur,
      processed,
      total,
      message,
    };
    const runId = this.activeRunIds[provider];
    if (runId) {
      this.db
        .update(syncRuns)
        .set({ processed, total, message })
        .where(eq(syncRuns.id, runId))
        .run();
    }
  }

  finishRun(provider: SyncProvider, status: 'success' | 'error', processed: number, total: number | null, message: string): void {
    const finishedAt = nowUnix();
    const cur = this.states[provider];
    this.states[provider] = {
      ...cur,
      status,
      processed,
      total,
      message,
      finishedAt,
    };
    const runId = this.activeRunIds[provider];
    if (runId) {
      this.db
        .update(syncRuns)
        .set({ status, processed, total, message, finishedAt })
        .where(eq(syncRuns.id, runId))
        .run();
      delete this.activeRunIds[provider];
    }
  }

  getStatus(): SyncStatusDTO {
    return {
      googleHealth: { ...this.states.google_health },
    };
  }
}
