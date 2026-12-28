import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';
import { runMigrations } from './migrate.js';

export type DrizzleDb = BetterSQLite3Database<typeof schema>;

export interface DatabaseContext {
  sqlite: Database.Database;
  db: DrizzleDb;
  close: () => void;
}

export function createDatabase(dbPath: string): DatabaseContext {
  const sqlite = new Database(dbPath);
  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });

  return {
    sqlite,
    db,
    close: () => {
      sqlite.close();
    },
  };
}
