import { DatasourceError } from '../errors';
import { limitRows } from '../limits';
import {
  DEFAULT_MAX_ROWS,
  DEFAULT_TIMEOUT_MS,
  type ColumnInfo,
  type Connector,
  type Dialect,
  type ExecuteOptions,
  type PreparedQuery,
  type Row,
  type SchemaTable,
  type TestResult,
} from '../types';

export interface ResolvedOptions {
  timeoutMs: number;
  maxRows: number;
}

/** Comportamento comum: limites, normalização de erros e agrupamento da introspecção. */
export abstract class BaseConnector implements Connector {
  abstract readonly dialect: Dialect;

  protected abstract open(query: PreparedQuery, opts: ResolvedOptions): AsyncIterable<Row>;
  protected abstract ping(): Promise<string | undefined>;
  protected abstract classify(err: unknown): 'TIMEOUT' | 'CONNECTION' | 'QUERY';
  abstract describe(query: PreparedQuery, options?: ExecuteOptions): Promise<ColumnInfo[]>;
  abstract introspect(): Promise<SchemaTable[]>;
  abstract close(): Promise<void>;

  protected resolve(o: ExecuteOptions = {}): ResolvedOptions {
    return { timeoutMs: o.timeoutMs ?? DEFAULT_TIMEOUT_MS, maxRows: o.maxRows ?? DEFAULT_MAX_ROWS };
  }

  stream(query: PreparedQuery, options?: ExecuteOptions): AsyncIterable<Row> {
    const opts = this.resolve(options);
    return limitRows(this.guarded(this.open(query, opts)), opts.maxRows);
  }

  private async *guarded(source: AsyncIterable<Row>): AsyncGenerator<Row> {
    try {
      yield* source;
    } catch (e) {
      throw this.normalize(e);
    }
  }

  protected normalize(e: unknown): DatasourceError {
    if (e instanceof DatasourceError) return e;
    const code = this.classify(e);
    const raw = e instanceof Error ? e.message : String(e);
    const msg = { TIMEOUT: 'A consulta excedeu o tempo limite', CONNECTION: 'Falha ao conectar ao banco de dados', QUERY: `Erro na consulta: ${raw}` }[code];
    return new DatasourceError(code, msg, e);
  }

  async test(): Promise<TestResult> {
    const t0 = Date.now();
    try {
      const serverVersion = await this.ping();
      return { ok: true, latencyMs: Date.now() - t0, serverVersion };
    } catch (e) {
      const err = this.normalize(e);
      return { ok: false, latencyMs: Date.now() - t0, error: err.message };
    }
  }
}

/** Agrupa linhas planas de introspecção em tabelas. */
export function groupColumns(
  rows: { schema?: string; table: string; kind: string; column: string; dbType: string; nullable: boolean }[],
  mapType: (t: string) => ColumnInfo['type'],
): SchemaTable[] {
  const map = new Map<string, SchemaTable>();
  for (const r of rows) {
    const key = `${r.schema ?? ''}.${r.table}`;
    let t = map.get(key);
    if (!t) {
      t = { schema: r.schema, name: r.table, kind: /view/i.test(r.kind) ? 'view' : 'table', columns: [] };
      map.set(key, t);
    }
    t.columns.push({ name: r.column, dbType: r.dbType, type: mapType(r.dbType), nullable: r.nullable });
  }
  return [...map.values()];
}

/** Envolve o SQL do usuário para descobrir colunas sem trazer linhas. */
export const wrapForDescribe = (sql: string) => `SELECT * FROM (${sql}) gz_describe WHERE 1 = 0`;
