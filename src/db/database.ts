import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import pg from 'pg';
import * as schema from './schema.js';

/** Both drivers expose the same query builder; the PGlite type is used as the
 * common surface so services stay driver-agnostic. */
export type Db = PgliteDatabase<typeof schema>;

export const DB = Symbol('DB');

const migrationsFolder = path.resolve(process.cwd(), 'drizzle');

/**
 * Uses a real PostgreSQL server when DATABASE_URL is set, otherwise an
 * embedded PGlite instance persisted on disk (zero-setup local development).
 */
export async function createDatabase(): Promise<{
  db: Db;
  close: () => Promise<void>;
  driver: string;
}> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const pool = new pg.Pool({ connectionString: url });
    const db = drizzlePg(pool, { schema });
    await migratePg(db, { migrationsFolder });
    return {
      db: db as unknown as Db,
      close: () => pool.end(),
      driver: 'postgres',
    };
  }

  // `memory://` keeps the database in RAM (used by the integration tests).
  const dir = process.env.PGLITE_DIR ?? '.data/pglite';
  const inMemory = dir.startsWith('memory://');
  const dataDir = inMemory ? dir : path.resolve(process.cwd(), dir);
  if (!inMemory) mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder });
  return { db, close: () => client.close(), driver: `pglite (${dataDir})` };
}
