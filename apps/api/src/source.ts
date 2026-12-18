import { extractParamNames, prepareQuery, type ColumnInfo, type DatasourceManager } from '@gabarize/datasources';
import type { Config } from './config';
import type { Db } from './db';
import { notFound } from './http';
import { toConnectionConfig } from './routes/connections';

/** Operações comuns sobre "conexão + SQL", usadas pelos datasets compartilhados e pela consulta própria do relatório. */
export function sourceHelpers({ db, config, manager }: { db: Db; config: Config; manager: DatasourceManager }) {
  const loadWithConnection = async (id: string) => {
    const row = await db.one(
      `SELECT d.*, c.dialect, c.host, c.port, c.database, c.username, c.password_enc, c.ssl, c.trust_cert, c.pool_max, c.max_concurrent
       FROM datasets d JOIN connections c ON c.id = d.connection_id WHERE d.id = $1`,
      [id],
    );
    if (!row) throw notFound('Dataset');
    return { row, cfg: toConnectionConfig(row, config) };
  };

  /** Valida o SQL (somente leitura) e devolve os parâmetros `$P{}` que ele usa. SQL vazio = ainda não definido. */
  const checkSql = async (sql: string, connectionId: string) => {
    const conn = await db.one('SELECT dialect FROM connections WHERE id = $1', [connectionId]);
    if (!conn) throw notFound('Conexão');
    if (!sql.trim()) return [];
    const names = extractParamNames(sql, conn.dialect);
    prepareQuery(sql, conn.dialect, Object.fromEntries(names.map((n) => [n, null])));
    return names;
  };

  /** Consulta as colunas no banco do cliente; falha de conexão não impede o cadastro. */
  const describe = async (id: string, cfg: any, sql: string): Promise<ColumnInfo[] | undefined> => {
    if (!sql.trim()) return [];
    try {
      return await manager.describe(id, cfg, { sql });
    } catch {
      return undefined;
    }
  };

  /** Conexão + SQL ainda não salvos (teste dentro do designer). */
  const loadConnection = async (connectionId: string) => {
    const row = await db.one('SELECT * FROM connections WHERE id = $1', [connectionId]);
    if (!row) throw notFound('Conexão');
    return { row, cfg: toConnectionConfig(row, config) };
  };

  return { loadWithConnection, checkSql, describe, loadConnection };
}
export type SourceHelpers = ReturnType<typeof sourceHelpers>;
