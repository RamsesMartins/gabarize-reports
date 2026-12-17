import pg from 'pg';

/** Acesso ao Postgres de metadados. `schema` isola instalações/testes via search_path. */
export class Db {
  readonly pool: pg.Pool;

  constructor(databaseUrl: string, schema = 'public') {
    this.pool = new pg.Pool({
      connectionString: databaseUrl,
      max: 10,
      options: `-c search_path=${schema.replace(/[^A-Za-z0-9_]/g, '')}`,
    });
    this.pool.on('error', () => {});
  }

  async query<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(text, params)).rows as T[];
  }

  async one<T = any>(text: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.query<T>(text, params))[0];
  }

  async tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }

  close() {
    return this.pool.end();
  }
}
