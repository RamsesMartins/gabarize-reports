import sql from 'mssql';
import { mapDbType } from '../type-map';
import type { ColumnInfo, ConnectionConfig, ExecuteOptions, PreparedQuery, Row, SchemaTable } from '../types';
import { BaseConnector, groupColumns, throwIfAborted, wrapForDescribe, type ResolvedOptions } from './base';

const pad = (n: number) => String(n).padStart(2, '0');

export class MsSqlConnector extends BaseConnector {
  readonly dialect = 'mssql' as const;
  private pool: sql.ConnectionPool;
  private connecting?: Promise<sql.ConnectionPool>;

  constructor(cfg: ConnectionConfig) {
    super();
    this.pool = new sql.ConnectionPool({
      server: cfg.host,
      port: cfg.port ?? 1433,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      connectionTimeout: 10_000,
      pool: { max: cfg.poolMax ?? 10, min: 0, idleTimeoutMillis: 30_000 },
      options: {
        encrypt: cfg.ssl !== false,
        trustServerCertificate: cfg.trustServerCertificate ?? false,
        useUTC: false, // Date <-> hora local, igual aos demais dialetos
        readOnlyIntent: true, // roteia para réplica de leitura quando houver Always On
      },
    });
    this.pool.on('error', () => {});
  }

  private connected() {
    return (this.connecting ??= this.pool.connect().catch((e) => {
      this.connecting = undefined;
      throw e;
    }));
  }

  private request(pool: sql.ConnectionPool, q: PreparedQuery, timeoutMs: number) {
    // `requestTimeout` por requisição (override suportado pelo driver, ausente nos tipos)
    const req = new (sql.Request as any)(pool, { requestTimeout: timeoutMs }) as sql.Request;
    for (const [name, v] of Object.entries(q.named)) {
      if (v instanceof Date) req.input(name, sql.DateTime2, v);
      else req.input(name, v as any);
    }
    return req;
  }

  protected async *open(q: PreparedQuery, opts: ResolvedOptions): AsyncGenerator<Row> {
    const pool = await this.connected();
    const req = this.request(pool, q, opts.timeoutMs);
    const dateCols = new Set<string>();
    req.on('recordset', (cols: Record<string, { type: unknown }>) => {
      for (const [name, c] of Object.entries(cols)) if (c.type === sql.Date) dateCols.add(name);
    });
    const readable = req.toReadableStream();
    const onAbort = () => req.cancel();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      throwIfAborted(opts.signal);
      req.query(q.sql).catch(() => {}); // erros chegam pelo stream
      for await (const row of readable) {
        for (const c of dateCols) {
          const v = row[c];
          if (v instanceof Date) row[c] = `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
        }
        yield row as Row;
      }
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
      if (!readable.destroyed) readable.destroy();
      req.cancel(); // no-op se já terminou; interrompe a consulta se saímos antes do fim
    }
  }

  protected async ping() {
    const pool = await this.connected();
    const r = await pool.request().query('SELECT CAST(SERVERPROPERTY(\'ProductVersion\') AS NVARCHAR(50)) AS v');
    return String(r.recordset[0]?.v);
  }

  protected classify(e: unknown) {
    const err = e as { code?: string; message?: string };
    if (err.code === 'ETIMEOUT' || /timeout/i.test(err.message ?? '') && err.code !== 'ESOCKET') return 'TIMEOUT' as const;
    if (err.code && /^(ESOCKET|ELOGIN|ECONN|ETIMEDOUT|ENOTFOUND|ENOTOPEN|ECONNCLOSED)/.test(err.code)) return 'CONNECTION' as const;
    return 'QUERY' as const;
  }

  async describe(q: PreparedQuery, options?: ExecuteOptions): Promise<ColumnInfo[]> {
    const opts = this.resolve(options);
    try {
      const pool = await this.connected();
      // ORDER BY sem TOP/OFFSET é inválido em subconsulta no T-SQL: usa a consulta original nesse caso
      const wrapped = await this.request(pool, q, opts.timeoutMs).query(wrapForDescribe(q.sql)).catch(() => undefined);
      const r = wrapped ?? (await this.request(pool, q, opts.timeoutMs).query(`SET ROWCOUNT 1; ${q.sql}`));
      return Object.values(r.recordset.columns).map((c) => {
        const dbType = (c.type as any)?.declaration ?? 'nvarchar';
        return { name: c.name, dbType, type: mapDbType(dbType) };
      });
    } catch (e) {
      throw this.normalize(e);
    }
  }

  async introspect(): Promise<SchemaTable[]> {
    try {
      const pool = await this.connected();
      const r = await pool.request().query(`
        SELECT c.TABLE_SCHEMA AS [schema], c.TABLE_NAME AS [table], t.TABLE_TYPE AS kind,
               c.COLUMN_NAME AS [column], c.DATA_TYPE AS dbType,
               CAST(CASE WHEN c.IS_NULLABLE = 'YES' THEN 1 ELSE 0 END AS BIT) AS nullable
        FROM INFORMATION_SCHEMA.COLUMNS c
        JOIN INFORMATION_SCHEMA.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
        ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION`);
      return groupColumns(r.recordset as any, mapDbType);
    } catch (e) {
      throw this.normalize(e);
    }
  }

  async close() {
    await this.pool.close();
  }
}
