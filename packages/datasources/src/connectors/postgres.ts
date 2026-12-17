import pg from 'pg';
import QueryStream from 'pg-query-stream';
import { mapDbType } from '../type-map';
import type { ColumnInfo, ConnectionConfig, ExecuteOptions, PreparedQuery, Row, SchemaTable } from '../types';
import { BaseConnector, groupColumns, throwIfAborted, wrapForDescribe, type ResolvedOptions } from './base';

// Datas puras viram 'AAAA-MM-DD' (sem fuso); numeric/int8 viram number.
const types = {
  getTypeParser(oid: number, format?: 'text' | 'binary') {
    if (oid === 1082) return (v: string) => v;
    if (oid === 1700 || oid === 20) return (v: string) => Number(v);
    return pg.types.getTypeParser(oid, format as 'text');
  },
};

export class PostgresConnector extends BaseConnector {
  readonly dialect = 'postgres' as const;
  private pool: pg.Pool;
  private clientConfig: pg.ClientConfig;

  constructor(cfg: ConnectionConfig) {
    super();
    this.clientConfig = {
      host: cfg.host, port: cfg.port ?? 5432, database: cfg.database, user: cfg.user, password: cfg.password,
      ssl: cfg.ssl ? { rejectUnauthorized: !cfg.trustServerCertificate } : undefined,
      connectionTimeoutMillis: 10_000, application_name: 'gabarize-reports',
    };
    this.pool = new pg.Pool({
      host: cfg.host,
      port: cfg.port ?? 5432,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      ssl: cfg.ssl ? { rejectUnauthorized: !cfg.trustServerCertificate } : undefined,
      max: cfg.poolMax ?? 10,
      application_name: 'gabarize-reports', // identifica nossas sessões no pg_stat_activity do cliente
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      types,
    });
    this.pool.on('error', () => {}); // erros de conexões ociosas não devem derrubar o processo
  }

  protected async *open(q: PreparedQuery, opts: ResolvedOptions): AsyncGenerator<Row> {
    const client = await this.pool.connect();
    let clean = false;
    let stream: QueryStream | undefined;
    const pid = (client as unknown as { processID: number }).processID;
    const onAbort = () => void this.cancelBackend(pid);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      throwIfAborted(opts.signal);
      await client.query('BEGIN READ ONLY');
      await client.query(`SET LOCAL statement_timeout = ${Math.trunc(opts.timeoutMs)}`);
      throwIfAborted(opts.signal); // o cancelamento só atinge consultas em andamento
      stream = client.query(new QueryStream(q.sql, q.positional, { batchSize: 500 }));
      for await (const row of stream) yield row as Row;
      clean = true;
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
      stream?.destroy();
      if (clean) await client.query('ROLLBACK').catch(() => { clean = false; });
      // conexão interrompida no meio do cursor não volta ao pool
      client.release(clean ? undefined : true);
    }
  }

  /** Usa uma conexão avulsa: o pool pode estar todo ocupado justamente pelas consultas a cancelar. */
  private async cancelBackend(pid: number) {
    const c = new pg.Client(this.clientConfig);
    try {
      await c.connect();
      await c.query('SELECT pg_cancel_backend($1)', [pid]);
    } catch { /* melhor esforço: o timeout da consulta continua valendo */ } finally {
      await c.end().catch(() => {});
    }
  }

  protected async ping() {
    const r = await this.pool.query('SHOW server_version');
    return String(r.rows[0]?.server_version);
  }

  protected classify(e: unknown) {
    const code = (e as { code?: string }).code;
    if (code === '57014') return 'TIMEOUT' as const;
    if (code && /^(08|28|ECONN|ENOTFOUND|ETIMEDOUT|57P)/.test(code)) return 'CONNECTION' as const;
    if (e instanceof Error && /timeout|ECONN|terminat/i.test(e.message) && !code) return 'CONNECTION' as const;
    return 'QUERY' as const;
  }

  async describe(q: PreparedQuery, options?: ExecuteOptions): Promise<ColumnInfo[]> {
    const opts = this.resolve(options);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query(`SET LOCAL statement_timeout = ${Math.trunc(opts.timeoutMs)}`);
      const r = await client.query({ text: wrapForDescribe(q.sql), values: q.positional });
      // dataTypeID → nome via pg_type
      const oids = [...new Set(r.fields.map((f) => f.dataTypeID))];
      const names = new Map<number, string>();
      if (oids.length) {
        const t = await client.query('SELECT oid::int AS oid, typname FROM pg_type WHERE oid = ANY($1::oid[])', [oids]);
        for (const row of t.rows) names.set(row.oid, row.typname);
      }
      return r.fields.map((f) => {
        const dbType = names.get(f.dataTypeID) ?? String(f.dataTypeID);
        return { name: f.name, dbType, type: mapDbType(dbType) };
      });
    } catch (e) {
      throw this.normalize(e);
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
  }

  async introspect(): Promise<SchemaTable[]> {
    try {
      const r = await this.pool.query(`
        SELECT c.table_schema AS schema, c.table_name AS "table", t.table_type AS kind,
               c.column_name AS "column", c.data_type AS "dbType", (c.is_nullable = 'YES') AS nullable
        FROM information_schema.columns c
        JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema')
        ORDER BY c.table_schema, c.table_name, c.ordinal_position`);
      return groupColumns(r.rows, mapDbType);
    } catch (e) {
      throw this.normalize(e);
    }
  }

  async close() {
    await this.pool.end();
  }
}
