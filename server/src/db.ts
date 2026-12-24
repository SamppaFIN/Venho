import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { config } from './config.ts';

pg.types.setTypeParser(pg.types.builtins.INT8, Number);

export const pool = new pg.Pool({ connectionString: config.databaseUrl });
pool.on('error', (err) => console.error('Tietokantayhteys katkesi:', err.message));

export type Db = Pick<pg.Pool, 'query'>;
type Row = Record<string, any>;

export async function many<T extends Row = Row>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

export async function one<T extends Row = Row>(db: Db, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await db.query<T>(sql, params)).rows[0];
}

export async function tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function migrate(): Promise<void> {
  const dir = new URL('../migrations/', import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  await tx(async (db) => {
    await db.query('select pg_advisory_xact_lock(727001)');
    await db.query('create table if not exists migrations (name text primary key, at timestamptz not null default now())');
    const done = new Set((await many(db, 'select name from migrations')).map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      await db.query(await readFile(new URL(file, dir), 'utf8'));
      await db.query('insert into migrations (name) values ($1)', [file]);
    }
  });
}
