import { createHash } from 'node:crypto';
import { DatasourceError } from './errors';
import { Semaphore } from './limits';
import { prepareQuery } from './prepare';
import { MsSqlConnector } from './connectors/mssql';
import { MySqlConnector } from './connectors/mysql';
import { OracleConnector } from './connectors/oracle';
import { PostgresConnector } from './connectors/postgres';
import type { ColumnInfo, ConnectionConfig, Connector, ExecuteOptions, FieldType, Row, SchemaTable, TestResult } from './types';

export function createConnector(cfg: ConnectionConfig): Connector {
  switch (cfg.dialect) {
    case 'postgres': return new PostgresConnector(cfg);
    case 'mysql': return new MySqlConnector(cfg);
    case 'mssql': return new MsSqlConnector(cfg);
    case 'oracle': return new OracleConnector(cfg);
    default: throw new Error(`Dialeto não suportado: ${(cfg as { dialect: string }).dialect}`);
  }
}

export interface ManagerOptions {
  /** Execuções simultâneas por conexão cadastrada. Padrão 10. */
  maxConcurrent?: number;
  /** Quanto uma execução espera na fila por vaga, em ms. Padrão 30.000. */
  queueWaitMs?: number;
}

interface Entry {
  fingerprint: string;
  connector: Connector;
  gate: Semaphore;
}

export interface QueryRequest {
  sql: string;
  params?: Record<string, unknown>;
  paramTypes?: Record<string, FieldType>;
}

/**
 * Mantém um connector (com pool próprio) e um limitador de concorrência por conexão cadastrada.
 * É o que protege o banco do cliente quando centenas de usuários rodam relatórios ao mesmo tempo.
 */
export class DatasourceManager {
  private entries = new Map<string, Entry>();
  constructor(private readonly opts: ManagerOptions = {}) {}

  /** O fingerprint inclui a senha: se a configuração mudar, o pool antigo é fechado. */
  private async entry(id: string, cfg: ConnectionConfig): Promise<Entry> {
    const fingerprint = createHash('sha256').update(JSON.stringify(cfg)).digest('hex');
    const cur = this.entries.get(id);
    if (cur?.fingerprint === fingerprint) return cur;
    if (cur) {
      this.entries.delete(id);
      await cur.connector.close().catch(() => {});
    }
    const e: Entry = {
      fingerprint,
      connector: createConnector(cfg),
      gate: new Semaphore(cfg.maxConcurrent ?? this.opts.maxConcurrent ?? 10),
    };
    this.entries.set(id, e);
    return e;
  }

  /** Executa em streaming. A vaga é liberada quando o consumidor termina ou interrompe a iteração. */
  async *query(id: string, cfg: ConnectionConfig, req: QueryRequest, options?: ExecuteOptions): AsyncGenerator<Row> {
    const prepared = prepareQuery(req.sql, cfg.dialect, req.params, req.paramTypes); // valida antes de pegar vaga
    const e = await this.entry(id, cfg);
    const release = await e.gate.acquire(this.opts.queueWaitMs);
    try {
      yield* e.connector.stream(prepared, options);
    } finally {
      release();
    }
  }

  async describe(id: string, cfg: ConnectionConfig, req: QueryRequest, options?: ExecuteOptions): Promise<ColumnInfo[]> {
    const prepared = prepareQuery(req.sql, cfg.dialect, nullParams(req), req.paramTypes);
    const e = await this.entry(id, cfg);
    const release = await e.gate.acquire(this.opts.queueWaitMs);
    try {
      return await e.connector.describe(prepared, options);
    } finally {
      release();
    }
  }

  async test(id: string, cfg: ConnectionConfig): Promise<TestResult> {
    return (await this.entry(id, cfg)).connector.test();
  }

  async introspect(id: string, cfg: ConnectionConfig): Promise<SchemaTable[]> {
    return (await this.entry(id, cfg)).connector.introspect();
  }

  stats(id: string): { inUse: number; waiting: number } | undefined {
    const e = this.entries.get(id);
    return e && { inUse: e.gate.inUse, waiting: e.gate.waiting };
  }

  async invalidate(id: string): Promise<void> {
    const e = this.entries.get(id);
    this.entries.delete(id);
    await e?.connector.close().catch(() => {});
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.entries.keys()].map((id) => this.invalidate(id)));
  }
}

/** No describe os valores reais não importam; parâmetros ausentes viram NULL. */
function nullParams(req: QueryRequest): Record<string, unknown> {
  const names = [...req.sql.matchAll(/\$P\{([A-Za-z_]\w*)\}/g)].map((m) => m[1]!);
  return { ...Object.fromEntries(names.map((n) => [n, null])), ...req.params };
}

export { DatasourceError };
