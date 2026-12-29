import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDatabase } from '../src/server/db/index.js';
import {
  upsertPlaybookEntry,
  updatePlaybookStatus,
  upsertEmbeddingDoc,
} from '../src/server/services/health-coach/playbook-store.js';
import { EpisodeMemoryService } from '../src/server/services/health-coach/memory.js';
import { getWakeupSleepSnapshot } from '../src/server/services/health-coach/schedule-runner.js';
import { SettingsService } from '../src/server/services/settings.js';
import type { LlmClient } from '../src/server/services/llm-client.js';

const tempDirs: string[] = [];

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-block4-'));
  tempDirs.push(dir);
  return createDatabase(path.join(dir, 'test.db'));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('Auditoría Bloque 4 — Playbook, Memoria, Scheduler y TZ', () => {
  it('upsertPlaybookEntry respeta status=archived y updatePlaybookStatus permite limpiar drift_note con null', () => {
    const dbCtx = createTempDb();
    try {
      const created = upsertPlaybookEntry(dbCtx.sqlite, {
        slug: 'regla-archivada-test',
        domain: 'sleep',
        title: 'Regla de prueba',
        summary: 'Resumen inicial',
        rule: null,
        stats: null,
        confidence: 'alta',
        status: 'active',
        driftNote: 'Drift previo',
      });
      expect(created.status).toBe('active');
      expect(created.driftNote).toBe('Drift previo');

      const cleared = updatePlaybookStatus(dbCtx.sqlite, created.id, 'active', null);
      expect(cleared?.driftNote).toBeNull();

      updatePlaybookStatus(dbCtx.sqlite, created.id, 'archived', 'Archivada manualmente');
      const afterUpsert = upsertPlaybookEntry(dbCtx.sqlite, {
        slug: 'regla-archivada-test',
        domain: 'sleep',
        title: 'Regla de prueba',
        summary: 'Intento de reactivación',
        rule: null,
        stats: null,
        confidence: 'alta',
        status: 'active',
      });
      expect(afterUpsert.status).toBe('archived');
    } finally {
      dbCtx.sqlite.close();
    }
  });

  it('EpisodeMemoryService.syncIndex no borra embeddings de semanas posteriores al regenerar un informe histórico', async () => {
    const dbCtx = createTempDb();
    try {
      upsertEmbeddingDoc(dbCtx.sqlite, {
        docKey: 'week:2026-12-21',
        docType: 'week_episode',
        dateIso: '2026-12-21',
        title: 'Semana reciente',
        contentText: 'Semana reciente con buenos entrenos',
        model: 'nomic-embed-text',
        embedding: [1, 0, 0],
      });

      const fakeLlm = {
        embed: async (_model: string, texts: string[]) => texts.map(() => [0.5, 0.5, 0]),
      } as unknown as LlmClient;

      const memory = new EpisodeMemoryService(dbCtx.sqlite, fakeLlm, () => 'nomic-embed-text');
      // Regeneramos un informe histórico de octubre (anterior a diciembre)
      await memory.syncIndex({
        dailyLogs: [],
        workouts: [],
        rangeEnd: '2026-10-15',
      });

      const row = dbCtx.sqlite
        .prepare('SELECT doc_key FROM coach_embeddings WHERE doc_key = ?')
        .get('week:2026-12-21') as { doc_key: string } | undefined;
      expect(row?.doc_key).toBe('week:2026-12-21');
    } finally {
      dbCtx.sqlite.close();
    }
  });

  it('getWakeupSleepSnapshot interpreta sleep_end_at en UTC respecto a Europe/Madrid (03:30Z = 05:30 local en verano)', () => {
    const dbCtx = createTempDb();
    try {
      const settings = {} as unknown as SettingsService;
      dbCtx.sqlite
        .prepare(
          `INSERT INTO health_daily_logs (date_iso, sleep_minutes, sleep_end_at, updated_at)
           VALUES ('2026-07-15', 420, '2026-07-15T03:30:00Z', 1)`
        )
        .run();

      const snap = getWakeupSleepSnapshot(
        {
          sqlite: dbCtx.sqlite,
          settings,
          timeZone: 'Europe/Madrid',
          isBusy: () => false,
          withRunningDueLock: async (fn) => fn(),
          generate: async () => {
            throw new Error('unused');
          },
        },
        '2026-07-15'
      );
      expect(snap).not.toBeNull();
      expect(snap!.sleepMinutes).toBe(420);
    } finally {
      dbCtx.sqlite.close();
    }
  });
});
