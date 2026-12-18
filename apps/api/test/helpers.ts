import { randomBytes } from 'node:crypto';
import { DatasourceManager } from '@gabarize/datasources';
import pg from 'pg';
import { buildApp } from '../src/app';
import { bootstrapAdmin } from '../src/bootstrap';
import type { Config } from '../src/config';
import { Db } from '../src/db';
import { bossSchema, startBoss, startWorker } from '../src/execution/queue';
import { migrate } from '../src/migrate';

export const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://gz:gz_pass@127.0.0.1:55433/gz';
export const ADMIN_PASSWORD = 'admin-pass-123';

export const testConfig = (schema: string, over: Partial<Config> = {}): Config => ({
  databaseUrl: DATABASE_URL,
  schema,
  secretKey: randomBytes(32),
  jwtSecret: randomBytes(32).toString('hex'),
  jwtExpiresIn: '1h',
  port: 0,
  host: '127.0.0.1',
  maxRows: 100_000,
  queryTimeoutMs: 20_000,
  defaultMaxConcurrent: 5,
  workerConcurrency: 4,
  embeddedWorker: true,
  maxFileBytes: 50 * 1024 * 1024,
  fileRetentionDays: 7,
  maxActivePerUser: 50,
  queueMaxWaitMs: 600_000,
  heartbeatMs: 250,
  trustProxy: false,
  logLevel: 'silent',
  loginRateMax: 1000,
  loginLockMax: 10,
  timezone: 'America/Sao_Paulo',
  scheduleMinIntervalSec: 300,
  scheduleTickMs: 60_000,
  mailMaxBytes: 20 * 1024 * 1024,
  bootstrapAdmin: { email: 'admin@example.com', password: ADMIN_PASSWORD },
  ...over,
});

/** Sobe a API num schema isolado do Postgres de metadados. */
export async function startApp(over: Partial<Config> = {}) {
  const schema = `t_${randomBytes(5).toString('hex')}`;
  const config = testConfig(schema, over);
  const db = new Db(DATABASE_URL, schema);
  await migrate(db, schema);
  await bootstrapAdmin(db, config);
  const manager = new DatasourceManager();
  const boss = await startBoss(config);
  await startWorker({ config, db, manager }, boss);
  const app = await buildApp(config, db, manager, boss);

  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, opts: { token?: string; body?: unknown } = {}) => {
    const res = await app.inject({
      method, url: `/api${url}`,
      headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
      payload: opts.body as never,
    });
    const isJson = String(res.headers['content-type']).includes('json');
    return { status: res.statusCode, headers: res.headers, json: isJson ? res.json() : undefined, raw: res.rawPayload };
  };
  const login = async (email: string, password: string) => (await call('POST', '/auth/login', { body: { email, password } })).json.token as string;

  const cleanup = async () => {
    await app.close();
    await boss.stop({ graceful: false, timeout: 10_000 });
    await db.pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await db.pool.query(`DROP SCHEMA IF EXISTS "${bossSchema(schema)}" CASCADE`);
    await db.close();
  };
  return { app, db, config, boss, manager, call, login, cleanup, schema };
}

/** Banco "do cliente" para os relatórios (mesmo servidor, schema public). */
export async function seedCustomerData() {
  const c = new pg.Client({ connectionString: DATABASE_URL });
  await c.connect();
  await c.query('DROP TABLE IF EXISTS public.gz_sales');
  await c.query('CREATE TABLE public.gz_sales (id int PRIMARY KEY, regiao varchar(30), produto varchar(60), valor numeric(12,2), dt date)');
  const rows = Array.from({ length: 300 }, (_, k) => {
    const i = k + 1;
    return `(${i}, '${['Norte', 'Sul', 'Leste'][i % 3]}', 'Produto ${i % 20}', ${(i % 50) + 0.5}, '2026-01-${String((i % 28) + 1).padStart(2, '0')}')`;
  });
  await c.query(`INSERT INTO public.gz_sales VALUES ${rows.join(',')}`);
  await c.end();
}
