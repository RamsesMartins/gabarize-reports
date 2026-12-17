import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './db';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

/** Aplica as migrações pendentes em ordem, cada uma em transação, com lock para instâncias concorrentes. */
export async function migrate(db: Db, schema = 'public'): Promise<string[]> {
  const safe = schema.replace(/[^A-Za-z0-9_]/g, '');
  const applied: string[] = [];
  await db.tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(727274)');
    await c.query(`CREATE SCHEMA IF NOT EXISTS "${safe}"`);
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(file)) continue;
      await c.query(readFileSync(join(dir, file), 'utf8'));
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      applied.push(file);
    }
  });
  return applied;
}
