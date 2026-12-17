export type Dialect = 'postgres' | 'mysql' | 'mssql' | 'oracle';
export type FieldType = 'string' | 'number' | 'date' | 'boolean';
export type Row = Record<string, unknown>;

export interface ConnectionConfig {
  dialect: Dialect;
  host: string;
  port?: number;
  /** Postgres/MySQL/MSSQL: nome do banco. Oracle: service name. */
  database: string;
  user: string;
  password: string;
  ssl?: boolean;
  /** MSSQL/Oracle com certificado autoassinado. Padrão: false. */
  trustServerCertificate?: boolean;
  /** Tamanho máximo do pool. Padrão 10. */
  poolMax?: number;
  /** Execuções simultâneas permitidas nesta conexão (usado pelo DatasourceManager). */
  maxConcurrent?: number;
}

export interface PreparedQuery {
  /** SQL final, sem comentários, com binds no formato do dialeto. */
  sql: string;
  /** Valores posicionais (postgres `$n`, mysql `?`). */
  positional: unknown[];
  /** Valores nomeados (mssql `@p_x`, oracle `:p_x`), chaves sem prefixo de sintaxe. */
  named: Record<string, unknown>;
}

export interface ExecuteOptions {
  /** Timeout da consulta em ms. Padrão 60.000. */
  timeoutMs?: number;
  /** Máximo de linhas; ao exceder lança DatasourceError('ROW_LIMIT'). Padrão 100.000. */
  maxRows?: number;
  /** Ao abortar, a consulta é cancelada NO BANCO (pg_cancel_backend, KILL QUERY, cancel, break). */
  signal?: AbortSignal;
}

export interface ColumnInfo {
  name: string;
  dbType: string;
  type: FieldType;
}

export interface SchemaTable {
  schema?: string;
  name: string;
  kind: 'table' | 'view';
  columns: (ColumnInfo & { nullable: boolean })[];
}

export interface TestResult {
  ok: boolean;
  latencyMs: number;
  serverVersion?: string;
  error?: string;
}

export interface Connector {
  readonly dialect: Dialect;
  test(): Promise<TestResult>;
  /** Lê as linhas em streaming (cursor). Interromper o `for await` cancela a consulta. */
  stream(query: PreparedQuery, options?: ExecuteOptions): AsyncIterable<Row>;
  /** Descobre as colunas que a consulta devolve, sem trazer linhas. */
  describe(query: PreparedQuery, options?: ExecuteOptions): Promise<ColumnInfo[]>;
  introspect(): Promise<SchemaTable[]>;
  close(): Promise<void>;
}

export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_ROWS = 100_000;
