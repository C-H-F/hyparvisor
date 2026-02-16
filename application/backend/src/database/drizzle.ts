import Database from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import databaseSetup0000 from '../../database/0000.sql.txt';
import databaseSetup0001 from '../../database/0001.sql.txt';
import { pkgname } from '../common.js';

const dbPath =
  Bun.env.HYPARVISOR_DB_PATH || '/var/lib/' + pkgname + '/hyparvisor.db';
const sqlite = new Database(dbPath);
export const db = drizzle(sqlite);

//Setup database
const userTableCheck = sqlite
  .query(
    "SELECT COUNT(*) as cnt FROM sqlite_master WHERE type='table' AND name='user'"
  )
  .get() as { cnt: number };
if (!userTableCheck || userTableCheck.cnt === 0) {
  for (const databaseSetup of [databaseSetup0000, databaseSetup0001])
    databaseSetup.split('--> statement-breakpoint').forEach((sql) => {
      if (sql.trim() === '') return;
      sqlite.prepare(sql).run();
    });
}
