import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { BackupFileDTO } from '../../shared/types.js';
import { DEFAULT_TIME_ZONE, formatLocalDateTimeIsoInTz, nowUnix } from '../utils/time.js';

export interface PruneOperationalResult {
  syncRunsDeleted: number;
  musicObsessionDeleted: number;
  musicOtherDeleted: number;
  coachRunsDeleted: number;
}

/**
 * Poda tablas operativas crecientes (sync_runs > 90d, music_window_cache hevy_obsession:* > 14d
 * y resto > 30d, coach_runs secundarios > 60d) y ejecuta checkpoint del WAL.
 */
export function pruneOperationalTables(
  sqlite: Database.Database,
  nowSec: number = nowUnix()
): PruneOperationalResult {
  if (!sqlite.open) {
    return {
      syncRunsDeleted: 0,
      musicObsessionDeleted: 0,
      musicOtherDeleted: 0,
      coachRunsDeleted: 0,
    };
  }

  const syncCutoff = nowSec - 90 * 86400;
  const musicObsessionCutoff = nowSec - 14 * 86400;
  const musicOtherCutoff = nowSec - 30 * 86400;
  const coachCutoff = nowSec - 60 * 86400;

  const result = sqlite.transaction(() => {
    const syncRes = sqlite
      .prepare('DELETE FROM sync_runs WHERE started_at < ?')
      .run(syncCutoff);
    const musicObsRes = sqlite
      .prepare(
        "DELETE FROM music_window_cache WHERE cache_key LIKE 'hevy_obsession:%' AND fetched_at < ?"
      )
      .run(musicObsessionCutoff);
    const musicOtherRes = sqlite
      .prepare(
        "DELETE FROM music_window_cache WHERE cache_key NOT LIKE 'hevy_obsession:%' AND fetched_at < ?"
      )
      .run(musicOtherCutoff);
    const coachRes = sqlite
      .prepare('DELETE FROM coach_runs WHERE is_primary = 0 AND created_at < ?')
      .run(coachCutoff);

    return {
      syncRunsDeleted: syncRes.changes,
      musicObsessionDeleted: musicObsRes.changes,
      musicOtherDeleted: musicOtherRes.changes,
      coachRunsDeleted: coachRes.changes,
    };
  })();

  sqlite.pragma('wal_checkpoint(TRUNCATE)');
  return result;
}

export class BackupService {
  private activeBackup: Promise<BackupFileDTO> | null = null;

  constructor(
    private readonly sqlite: Database.Database,
    private readonly backupsDir: string,
    private readonly timeZone = DEFAULT_TIME_ZONE
  ) {
    fs.mkdirSync(this.backupsDir, { recursive: true });
  }

  createBackup(keepLast = 10): Promise<BackupFileDTO> {
    if (this.activeBackup) return this.activeBackup;
    this.activeBackup = this.runCreateBackup(keepLast).finally(() => {
      this.activeBackup = null;
    });
    return this.activeBackup;
  }

  pruneDatabaseTables(): PruneOperationalResult {
    return pruneOperationalTables(this.sqlite);
  }

  async pruneTempFiles(maxAgeMs = 3_600_000): Promise<number> {
    let entries: string[];
    try {
      entries = await fs.promises.readdir(this.backupsDir);
    } catch {
      return 0;
    }
    const cutoffMs = Date.now() - Math.max(0, maxAgeMs);
    let deleted = 0;
    for (const name of entries) {
      if (!name.startsWith('.tmp-petao-')) continue;
      const full = path.join(this.backupsDir, name);
      try {
        const st = await fs.promises.stat(full);
        if (st.isFile() && st.mtimeMs <= cutoffMs) {
          await fs.promises.unlink(full);
          deleted += 1;
        }
      } catch {
        // Ignorar errores al limpiar temporales huérfanos
      }
    }
    return deleted;
  }

  private async pathExists(targetPath: string): Promise<boolean> {
    try {
      await fs.promises.access(targetPath);
      return true;
    } catch {
      return false;
    }
  }

  private async runCreateBackup(keepLast: number): Promise<BackupFileDTO> {
    const localIso = formatLocalDateTimeIsoInTz(new Date(), this.timeZone);
    // YYYY-MM-DDTHH:mm:ss -> YYYYMMDD-HHmmss
    const stamp = `${localIso.slice(0, 10).replace(/-/g, '')}-${localIso.slice(11, 19).replace(/:/g, '')}`;
    let filename = `petao-${stamp}.db`;
    let destPath = path.join(this.backupsDir, filename);
    let suffix = 2;
    while (await this.pathExists(destPath)) {
      filename = `petao-${stamp}-${suffix}.db`;
      destPath = path.join(this.backupsDir, filename);
      suffix += 1;
    }

    const tmpPath = path.join(this.backupsDir, `.tmp-${filename}-${Date.now()}`);
    try {
      if (!this.sqlite.open) {
        throw new Error('Base de datos cerrada');
      }
      await this.sqlite.backup(tmpPath);
      await fs.promises.rename(tmpPath, destPath);
    } catch (err) {
      try {
        await fs.promises.unlink(tmpPath);
      } catch {
        // Ignorar fallo al limpiar temporal
      }
      throw err;
    }

    await this.rotateBackups(keepLast, filename);

    const stat = await fs.promises.stat(destPath);
    return {
      filename,
      sizeBytes: stat.size,
      createdAt: Math.floor(stat.mtimeMs / 1000),
    };
  }

  async listBackups(): Promise<BackupFileDTO[]> {
    let entries: string[];
    try {
      entries = await fs.promises.readdir(this.backupsDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return [];
      }
      throw err;
    }
    const matching = entries.filter((name) => /^(petao|traza)-[\w-]+\.db$/.test(name));
    const stats = await Promise.all(
      matching.map(async (filename) => {
        const full = path.join(this.backupsDir, filename);
        const stat = await fs.promises.stat(full);
        return {
          filename,
          sizeBytes: stat.size,
          createdAt: Math.floor(stat.mtimeMs / 1000),
        };
      })
    );
    return stats.sort((a, b) => b.createdAt - a.createdAt || b.filename.localeCompare(a.filename));
  }

  async resolveBackupPath(filename: string): Promise<string | null> {
    if (!/^(petao|traza)-[\w-]+\.db$/.test(filename)) return null;
    const full = path.join(this.backupsDir, filename);
    try {
      const stat = await fs.promises.stat(full);
      return stat.isFile() ? full : null;
    } catch {
      return null;
    }
  }

  private async rotateBackups(keepLast: number, preserveFilename?: string): Promise<void> {
    const safeKeep = Math.max(1, Number.isFinite(keepLast) ? Math.trunc(keepLast) : 10);
    const all = (await this.listBackups()).filter((b) => b.filename !== preserveFilename);
    const maxOthers = Math.max(0, safeKeep - (preserveFilename ? 1 : 0));
    if (all.length <= maxOthers) return;
    for (const old of all.slice(maxOthers)) {
      const target = path.join(this.backupsDir, old.filename);
      try {
        await fs.promises.unlink(target);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          throw err;
        }
      }
    }
  }
}
