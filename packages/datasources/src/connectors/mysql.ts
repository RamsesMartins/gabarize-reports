import mysql from 'mysql2';
import { mapDbType } from '../type-map';
import type { ColumnInfo, ConnectionConfig, ExecuteOptions, PreparedQuery, Row, SchemaTable } from '../types';
import { BaseConnector, groupColumns, throwIfAborted, wrapForDescribe, type ResolvedOptions } from './base';

type Conn = mysql.PoolConnection;

const getConn = (pool: mysql.Pool) =>
  new Promise<Conn>((res, rej) => pool.getConnection((e, c) => (e ? rej(e) : res(c))));
const run = <T = any>(c: Conn, sql: string, values?: unknown[]) =>
  new Promise<{ rows: T; fields: mysql.FieldPacket[] }>((res, rej) =>
    c.query(sql, values, (e, rows, fields) => (e ? rej(e) : res({ rows: rows as T, fields: fields as mysql.FieldPacket[] }))),
  );

// Tipos numéricos do protocolo MySQL (para mapear o describe sem depender de nomes).
const TYPE_NAMES: Record<number, string> = {
  0: 'decimal', 1: 'tinyint', 2: 'smallint', 3: 'int', 4: 'float', 5: 'double', 7: 'timestamp', 8: 'bigint',
  9: 'mediumint', 10: 'date', 11: 'time', 12: 'datetime', 13: 'year', 16: 'bit', 246: 'decimal', 252: 'text',
  253: 'varchar', 254: 'char', 245: 'json',
};

export class MySqlConnector extends BaseConnector {
  readonly dialect = 'mysql' as const;
  private pool: mysql.Pool;
  private database: string;
  private connConfig: mysql.ConnectionOptions;

  constructor(cfg: ConnectionConfig) {
    super();
    this.database = cfg.database;
    this.connConfig = {
      host: cfg.host, port: cfg.port ?? 3306, database: cfg.database, user: cfg.user, password: cfg.password,
      ssl: cfg.ssl ? { rejectUnauthorized: !cfg.trustServerCertificate } : undefined, connectTimeout: 10_000,
    };
    this.pool = mysql.createPool({
      host: cfg.host,
      port: cfg.port ?? 3306,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      ssl: cfg.ssl ? { rejectUnauthorized: !cfg.trustServerCertificate } : undefined,
      connectionLimit: cfg.poolMax ?? 10,
      connectTimeout: 10_000,
      decimalNumbers: true,
      typeCast(field, next) {
        if (field.type === 'DATE') return field.string(); // 'AAAA-MM-DD', sem fuso
        return next();
      },
    });
  }

  protected async *open(q: PreparedQuery, opts: ResolvedOptions): AsyncGenerator<Row> {
    const conn = await getConn(this.pool);
    let clean = false;
    const threadId = conn.threadId;
    const onAbort = () => void this.killQuery(threadId);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      throwIfAborted(opts.signal);
      await run(conn, `SET SESSION MAX_EXECUTION_TIME = ${Math.trunc(opts.timeoutMs)}`).catch(() => {}); // MariaDB não suporta
      await run(conn, 'START TRANSACTION READ ONLY');
      throwIfAborted(opts.signal);
      const stream = conn.query(q.sql, q.positional).stream({ highWaterMark: 500 });
      try {
        for await (const row of stream) yield row as Row;
        clean = true;
      } finally {
        stream.destroy();
      }
      await run(conn, 'ROLLBACK');
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
      if (clean) conn.release();
      else conn.destroy(); // consulta interrompida: descarta a conexão
    }
  }

  /** Conexão avulsa: `KILL QUERY` interrompe a consulta sem derrubar a sessão. `threadId` vem do driver (número). */
  private killQuery(threadId: number) {
    return new Promise<void>((resolve) => {
      const c = mysql.createConnection(this.connConfig);
      c.on('error', () => resolve());
      c.query(`KILL QUERY ${Number(threadId)}`, () => c.end(() => resolve()));
    });
  }

  protected async ping() {
    const c = await getConn(this.pool);
    try {
      const { rows } = await run<{ v: string }[]>(c, 'SELECT VERSION() AS v');
      return rows[0]?.v;
    } finally {
      c.release();
    }
  }

  protected classify(e: unknown) {
    const err = e as { code?: string; errno?: number };
    if (err.errno === 3024 || err.errno === 1969 || err.code === 'ER_QUERY_TIMEOUT') return 'TIMEOUT' as const;
    if (err.code && /^(ECONN|ENOTFOUND|ETIMEDOUT|PROTOCOL_|ER_ACCESS_DENIED|ER_DBACCESS)/.test(err.code)) return 'CONNECTION' as const;
    return 'QUERY' as const;
  }

  async describe(q: PreparedQuery, _options?: ExecuteOptions): Promise<ColumnInfo[]> {
    const c = await getConn(this.pool);
    try {
      const { fields } = await run(c, wrapForDescribe(q.sql), q.positional);
      return fields.map((f) => {
        const dbType = TYPE_NAMES[(f as any).columnType ?? (f as any).type] ?? 'varchar';
        return { name: f.name, dbType, type: mapDbType(dbType) };
      });
    } catch (e) {
      throw this.normalize(e);
    } finally {
      c.release();
    }
  }

  async introspect(): Promise<SchemaTable[]> {
    const c = await getConn(this.pool);
    try {
      const { rows } = await run<any[]>(
        c,
        `SELECT c.table_schema AS \`schema\`, c.table_name AS \`table\`, t.table_type AS kind,
                c.column_name AS \`column\`, c.data_type AS dbType, (c.is_nullable = 'YES') AS nullable
         FROM information_schema.columns c
         JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
         WHERE c.table_schema = ?
         ORDER BY c.table_name, c.ordinal_position`,
        [this.database],
      );
      return groupColumns(rows.map((r) => ({ ...r, nullable: !!r.nullable })), mapDbType);
    } catch (e) {
      throw this.normalize(e);
    } finally {
      c.release();
    }
  }

  async close() {
    await new Promise<void>((res) => this.pool.end(() => res()));
  }
}
