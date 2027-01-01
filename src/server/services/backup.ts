import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { BackupFileDTO } from '../../shared/types.js';
import { runMigrations } from '../db/migrate.js';
import { DEFAULT_TIME_ZONE, formatLocalDateTimeIsoInTz, nowUnix } from '../utils/time.js';

const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'ascii');
const REQUIRED_RESTORE_TABLES = ['app_settings', 'fitness_workouts'] as const;

export const MAX_RESTORE_UPLOAD_BYTES = 64 * 1024 * 1024;

export interface RestoreBackupResult {
  restoredFrom: string;
  safetyBackup: BackupFileDTO;
  tablesRestored: number;
}

export class BackupValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupValidationError';
  }
}

export interface PruneOperationalResult {
  syncRunsDeleted: number;
  musicObsessionDeleted: number;
  musicOtherDeleted: number;
  coachRunsDeleted: number;
  coachBlobsPruned: number;
}

/**
 * Poda tablas operativas crecientes (sync_runs > 90d, music_window_cache hevy_obsession:* > 14d
 * y resto > 30d, coach_runs secundarios > 60d, blobs pesados de coach_runs primarios > 90d
 * conservando intacto `output_json`) y ejecuta checkpoint del WAL.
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
      coachBlobsPruned: 0,
    };
  }

  const syncCutoff = nowSec - 90 * 86400;
  const musicObsessionCutoff = nowSec - 14 * 86400;
  const musicOtherCutoff = nowSec - 30 * 86400;
  const coachCutoff = nowSec - 60 * 86400;
  const coachBlobCutoff = nowSec - 90 * 86400;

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
    const coachBlobRes = sqlite
      .prepare(
        `UPDATE coach_runs
         SET input_json = NULL,
             trace_json = NULL,
             steps_json = NULL
         WHERE is_primary = 1
           AND created_at < ?
           AND (input_json IS NOT NULL OR trace_json IS NOT NULL OR steps_json IS NOT NULL)`
      )
      .run(coachBlobCutoff);

    return {
      syncRunsDeleted: syncRes.changes,
      musicObsessionDeleted: musicObsRes.changes,
      musicOtherDeleted: musicOtherRes.changes,
      coachRunsDeleted: coachRes.changes,
      coachBlobsPruned: coachBlobRes.changes,
    };
  })();

  sqlite.pragma('wal_checkpoint(TRUNCATE)');
  return result;
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function hasSqliteMagicHeader(filePath: string): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(16);
    const read = fs.readSync(fd, buf, 0, 16, 0);
    return read === 16 && buf.equals(SQLITE_HEADER);
  } finally {
    fs.closeSync(fd);
  }
}

function validateCandidateSqliteFile(filePath: string): void {
  if (!hasSqliteMagicHeader(filePath)) {
    throw new BackupValidationError('El archivo no es una base de datos SQLite válida');
  }
  let probe: Database.Database | null = null;
  try {
    probe = new Database(filePath, { readonly: true, fileMustExist: true });
    const checkRows = probe.pragma('quick_check') as Array<Record<string, unknown>>;
    const allOk =
      checkRows.length > 0 &&
      checkRows.every((r) => String(Object.values(r)[0] ?? '').toLowerCase() === 'ok');
    if (!allOk) {
      throw new BackupValidationError('La verificación de integridad SQLite (quick_check) ha fallado');
    }
    const tables = probe
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    const tableNames = new Set(tables.map((t) => t.name));
    for (const required of REQUIRED_RESTORE_TABLES) {
      if (!tableNames.has(required)) {
        throw new BackupValidationError(
          `El backup no contiene la tabla esencial "${required}"`
        );
      }
    }
  } catch (err) {
    if (err instanceof BackupValidationError) throw err;
    throw new BackupValidationError(
      err instanceof Error ? `Backup SQLite ilegible: ${err.message}` : 'Backup SQLite ilegible'
    );
  } finally {
    try {
      probe?.close();
    } catch {
      // Ignorar error cerrando sonda
    }
  }
}

export class BackupService {
  private activeBackup: Promise<BackupFileDTO> | null = null;
  private activeRestore: Promise<RestoreBackupResult> | null = null;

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

  restoreFromBackupFile(filename: string): Promise<RestoreBackupResult> {
    if (this.activeRestore) {
      return Promise.reject(new BackupValidationError('Ya hay una restauración en curso'));
    }
    this.activeRestore = this.runRestoreByFilename(filename).finally(() => {
      this.activeRestore = null;
    });
    return this.activeRestore;
  }

  restoreFromBuffer(bytes: Buffer, label = 'upload.db'): Promise<RestoreBackupResult> {
    if (this.activeRestore) {
      return Promise.reject(new BackupValidationError('Ya hay una restauración en curso'));
    }
    this.activeRestore = this.runRestoreFromBuffer(bytes, label).finally(() => {
      this.activeRestore = null;
    });
    return this.activeRestore;
  }

  private async runRestoreByFilename(filename: string): Promise<RestoreBackupResult> {
    const resolved = await this.resolveBackupPath(filename);
    if (!resolved) {
      throw new BackupValidationError('Backup no encontrado');
    }
    return this.restoreValidatedFilePath(resolved, filename);
  }

  private async runRestoreFromBuffer(bytes: Buffer, label: string): Promise<RestoreBackupResult> {
    if (bytes.byteLength < 16) {
      throw new BackupValidationError('El archivo no es una base de datos SQLite válida');
    }
    if (bytes.byteLength > MAX_RESTORE_UPLOAD_BYTES) {
      throw new BackupValidationError('El archivo supera el tamaño máximo permitido (64 MB)');
    }
    if (!bytes.subarray(0, 16).equals(SQLITE_HEADER)) {
      throw new BackupValidationError('El archivo no es una base de datos SQLite válida');
    }
    const tmpPath = path.join(this.backupsDir, `.tmp-petao-restore-${Date.now()}.db`);
    await fs.promises.writeFile(tmpPath, bytes);
    try {
      return await this.restoreValidatedFilePath(tmpPath, label);
    } finally {
      try {
        await fs.promises.unlink(tmpPath);
      } catch {
        // Ignorar si ya fue eliminado
      }
    }
  }

  private async restoreValidatedFilePath(
    candidatePath: string,
    restoredFromLabel: string
  ): Promise<RestoreBackupResult> {
    if (!this.sqlite.open) {
      throw new Error('Base de datos cerrada');
    }
    // 1. Validar integridad y esquema mínimo en conexión readonly independiente
    validateCandidateSqliteFile(candidatePath);

    // 2. Copia de seguridad preventiva automática antes de tocar la base viva
    const safetyBackup = await this.createBackup(10);

    // 3. Copiar tablas en caliente mediante ATTACH DATABASE (compatible Windows/Linux sin EBUSY)
    let tablesRestored = 0;
    const escapedPath = candidatePath.replace(/'/g, "''");
    this.sqlite.pragma('foreign_keys = OFF');
    try {
      this.sqlite.exec(`ATTACH DATABASE '${escapedPath}' AS restore_db`);
      try {
        const mainTables = (
          this.sqlite
            .prepare(
              "SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            )
            .all() as Array<{ name: string }>
        ).map((t) => t.name);
        const restoreTables = new Set(
          (
            this.sqlite
              .prepare(
                "SELECT name FROM restore_db.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
              )
              .all() as Array<{ name: string }>
          ).map((t) => t.name)
        );

        const copyAll = this.sqlite.transaction(() => {
          for (const table of mainTables) {
            const qTable = quoteIdent(table);
            if (!restoreTables.has(table)) {
              this.sqlite.exec(`DELETE FROM main.${qTable}`);
              continue;
            }
            const mainCols = (
              this.sqlite.pragma(`main.table_info(${qTable})`) as Array<{ name: string }>
            ).map((c) => c.name);
            const restoreCols = new Set(
              (
                this.sqlite.pragma(`restore_db.table_info(${qTable})`) as Array<{ name: string }>
              ).map((c) => c.name)
            );
            const commonCols = mainCols.filter((c) => restoreCols.has(c));
            if (commonCols.length === 0) continue;

            const colList = commonCols.map(quoteIdent).join(', ');
            this.sqlite.exec(`DELETE FROM main.${qTable}`);
            this.sqlite.exec(
              `INSERT INTO main.${qTable} (${colList}) SELECT ${colList} FROM restore_db.${qTable}`
            );
            tablesRestored += 1;
          }
        });
        copyAll();
      } finally {
        try {
          this.sqlite.exec('DETACH DATABASE restore_db');
        } catch {
          // Ignorar si ya está desacoplado
        }
      }
    } finally {
      this.sqlite.pragma('foreign_keys = ON');
    }

    runMigrations(this.sqlite);
    this.sqlite.pragma('wal_checkpoint(TRUNCATE)');

    return {
      restoredFrom: restoredFromLabel,
      safetyBackup,
      tablesRestored,
    };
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
