import fs from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  port: number;
  dataDir: string;
  backupsDir: string;
  dbPath: string;
  timeZone: string;
  username: string;
  initialPassword?: string;
  initialLlmBaseUrl?: string;
  initialLlmModel?: string;
  initialTrazaMusicBaseUrl?: string;
  initialTrazaMusicToken?: string;
  isProduction: boolean;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const dataDir = path.resolve(overrides.dataDir ?? process.env.DATA_DIR ?? './data');
  const backupsDir = path.join(dataDir, 'backups');
  const dbPath = overrides.dbPath ?? path.join(dataDir, 'petao.db');

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });

  const rawPort = process.env.PORT?.trim();
  const port = overrides.port ?? (rawPort ? Number(rawPort) : 4010);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Puerto inválido en configuración: ${String(overrides.port ?? process.env.PORT)}`);
  }

  return {
    port,
    dataDir,
    backupsDir,
    dbPath,
    timeZone: overrides.timeZone ?? process.env.TZ ?? 'Europe/Madrid',
    username: overrides.username ?? process.env.PETAO_USERNAME ?? process.env.TRAZA_USERNAME ?? 'admin',
    initialPassword:
      overrides.initialPassword ??
      (process.env.PETAO_PASSWORD?.trim() || process.env.TRAZA_PASSWORD?.trim() || undefined),
    initialLlmBaseUrl: overrides.initialLlmBaseUrl ?? (process.env.LLM_BASE_URL?.trim() || undefined),
    initialLlmModel: overrides.initialLlmModel ?? (process.env.LLM_MODEL?.trim() || undefined),
    initialTrazaMusicBaseUrl:
      overrides.initialTrazaMusicBaseUrl ?? (process.env.TRAZA_MUSIC_BASE_URL?.trim() || undefined),
    initialTrazaMusicToken:
      overrides.initialTrazaMusicToken ?? (process.env.TRAZA_MUSIC_TOKEN?.trim() || undefined),
    isProduction: overrides.isProduction ?? process.env.NODE_ENV === 'production',
  };
}
