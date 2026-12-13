import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runGlobalMigrations } from './globalSchema';
import { seedGlobalDatabase } from './seed';

export interface GlobalDbHandle {
  db: Database.Database;
  filePath: string;
  appliedMigrations: number[];
  close: () => void;
}

export function openGlobalDatabase(filePath?: string): GlobalDbHandle {
  const targetPath = filePath ?? path.resolve(process.cwd(), 'data', 'weplay-global.sqlite');

  if (targetPath !== ':memory:') {
    const dir = path.dirname(targetPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(targetPath);
  if (targetPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  const appliedMigrations = runGlobalMigrations(db);
  seedGlobalDatabase(db);

  return {
    db,
    filePath: targetPath,
    appliedMigrations,
    close: () => {
      db.close();
    },
  };
}
