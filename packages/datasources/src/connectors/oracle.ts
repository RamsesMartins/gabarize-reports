import oracledb from 'oracledb';
import { mapDbType } from '../type-map';
import type { ColumnInfo, ConnectionConfig, ExecuteOptions, PreparedQuery, Row, SchemaTable } from '../types';
import { BaseConnector, groupColumns, throwIfAborted, wrapForDescribe, type ResolvedOptions } from './base';

/** Identificadores sem aspas vêm em MAIÚSCULAS do Oracle; normaliza para minúsculas (F.nome). */
const norm = (name: string) => (name === name.toUpperCase() ? name.toLowerCase() : name);

export class OracleConnector extends BaseConnector {
  readonly dialect = 'oracle' as const;
  private poolPromise?: Promise<oracledb.Pool>;

  constructor(private cfg: ConnectionConfig) {
    super();
  }

  private pool() {
    return (this.poolPromise ??= oracledb
      .createPool({
        user: this.cfg.user,
        password: this.cfg.password,
        connectString: `${this.cfg.host}:${this.cfg.port ?? 1521}/${this.cfg.database}`,
        poolMin: 0,
        poolMax: this.cfg.poolMax ?? 10,
        poolTimeout: 30,
        queueTimeout: 10_000,
      })
      .catch((e) => {
        this.poolPromise = undefined;
        throw e;
      }));
  }

  private async withConn<T>(fn: (c: oracledb.Connection) => Promise<T>, timeoutMs?: number): Promise<T> {
    const conn = await (await this.pool()).getConnection();
    try {
      if (timeoutMs) conn.callTimeout = timeoutMs;
      return await fn(conn);
    } finally {
      await conn.close().catch(() => {});
    }
  }

  private binds(q: PreparedQuery) {
    return Object.fromEntries(Object.entries(q.named).map(([k, v]) => [k, v === undefined ? null : v]));
  }

  /**
   * ORA-01466: o snapshot do `SET TRANSACTION READ ONLY` é anterior a um DDL recente na tabela.
   * Some em poucos segundos; tentamos de novo (só se nenhuma linha foi entregue ainda).
   */
  protected async *open(q: PreparedQuery, opts: ResolvedOptions): AsyncGenerator<Row> {
    for (let attempt = 0; ; attempt++) {
      let delivered = false;
      try {
        for await (const row of this.openOnce(q, opts)) {
          delivered = true;
          yield row;
        }
        return;
      } catch (e) {
        if (!delivered && attempt < 3 && /ORA-01466/.test((e as Error).message)) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        throw e;
      }
    }
  }

  private async *openOnce(q: PreparedQuery, opts: ResolvedOptions): AsyncGenerator<Row> {
    const conn = await (await this.pool()).getConnection();
    let stream: ReturnType<oracledb.Connection['queryStream']> | undefined;
    const onAbort = () => void conn.break().catch(() => {}); // interrompe a chamada em andamento (ORA-01013)
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      throwIfAborted(opts.signal);
      conn.callTimeout = opts.timeoutMs;
      await conn.execute('SET TRANSACTION READ ONLY');
      throwIfAborted(opts.signal);
      stream = conn.queryStream(q.sql, this.binds(q), {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
        fetchArraySize: 500,
      });
      for await (const row of stream) {
        const out: Row = {};
        for (const [k, v] of Object.entries(row as Record<string, unknown>)) out[norm(k)] = v;
        yield out;
      }
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
      stream?.destroy();
      await conn.rollback().catch(() => {});
      await conn.close().catch(() => {});
    }
  }

  protected async ping() {
    return this.withConn(async (c) => c.oracleServerVersionString, 10_000);
  }

  protected classify(e: unknown) {
    const msg = (e as Error)?.message ?? '';
    if (/DPI-1067|ORA-03156|ORA-01013|NJS-123|call timeout/i.test(msg)) return 'TIMEOUT' as const;
    if (/NJS-040|NJS-500|NJS-503|ORA-12\d{3}|ORA-01017|DPI-1080|ECONN|ENOTFOUND|ORA-28000/i.test(msg)) return 'CONNECTION' as const;
    return 'QUERY' as const;
  }

  async describe(q: PreparedQuery, options?: ExecuteOptions): Promise<ColumnInfo[]> {
    const opts = this.resolve(options);
    try {
      return await this.withConn(async (c) => {
        const r = await c.execute(wrapForDescribe(q.sql), this.binds(q), { outFormat: oracledb.OUT_FORMAT_OBJECT, maxRows: 1 });
        return (r.metaData ?? []).map((m) => {
          const dbType = (m.dbTypeName ?? 'VARCHAR2').toLowerCase();
          return { name: norm(m.name), dbType, type: mapDbType(dbType) };
        });
      }, opts.timeoutMs);
    } catch (e) {
      throw this.normalize(e);
    }
  }

  /** Introspecção do schema do próprio usuário (tabelas e views). */
  async introspect(): Promise<SchemaTable[]> {
    try {
      return await this.withConn(async (c) => {
        const r = await c.execute<any>(
          `SELECT o.object_name AS "table", o.object_type AS "kind", tc.column_name AS "column",
                  tc.data_type AS "dbType", tc.nullable AS "nullable"
           FROM user_objects o
           JOIN user_tab_columns tc ON tc.table_name = o.object_name
           WHERE o.object_type IN ('TABLE', 'VIEW')
           ORDER BY o.object_name, tc.column_id`,
          [],
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );
        return groupColumns(
          (r.rows ?? []).map((x: any) => ({
            table: norm(x.table), kind: x.kind, column: norm(x.column), dbType: x.dbType, nullable: x.nullable === 'Y',
          })),
          mapDbType,
        );
      });
    } catch (e) {
      throw this.normalize(e);
    }
  }

  async close() {
    if (this.poolPromise) await (await this.poolPromise).close(5).catch(() => {});
  }
}
