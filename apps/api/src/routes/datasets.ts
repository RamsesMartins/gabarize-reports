import { extractParamNames, prepareQuery, type ColumnInfo } from '@gabarize/datasources';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { idParams, notFound, parse } from '../http';
import { toConnectionConfig } from './connections';

const Body = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).nullish(),
  connectionId: z.string().uuid(),
  sql: z.string().min(1).max(100_000),
});

const view = (r: any) => ({
  id: r.id, name: r.name, description: r.description, connectionId: r.connection_id, sql: r.sql,
  fields: r.fields, parameters: r.parameters, createdAt: r.created_at, updatedAt: r.updated_at,
});

export function datasetRoutes(app: FastifyInstance, { db, config, manager, guard, audit }: Deps) {
  const designers = { preHandler: guard('admin', 'designer') };

  const loadWithConnection = async (id: string) => {
    const row = await db.one(
      `SELECT d.*, c.dialect, c.host, c.port, c.database, c.username, c.password_enc, c.ssl, c.trust_cert, c.pool_max, c.max_concurrent
       FROM datasets d JOIN connections c ON c.id = d.connection_id WHERE d.id = $1`,
      [id],
    );
    if (!row) throw notFound('Dataset');
    return { row, cfg: toConnectionConfig(row, config) };
  };

  /** Valida o SQL (somente leitura) e devolve os parâmetros `$P{}` que ele usa. */
  const checkSql = async (sql: string, connectionId: string) => {
    const conn = await db.one('SELECT dialect FROM connections WHERE id = $1', [connectionId]);
    if (!conn) throw notFound('Conexão');
    const names = extractParamNames(sql, conn.dialect);
    prepareQuery(sql, conn.dialect, Object.fromEntries(names.map((n) => [n, null])));
    return names;
  };

  /** Consulta as colunas no banco do cliente; falha de conexão não impede o cadastro. */
  const describe = async (id: string, cfg: any, sql: string): Promise<ColumnInfo[] | undefined> => {
    try {
      return await manager.describe(id, cfg, { sql });
    } catch {
      return undefined;
    }
  };

  const withParams = (r: any) => ({ ...r, parameters: extractParamNames(r.sql, r.dialect ?? 'postgres') });

  app.get('/datasets', designers, async () =>
    (await db.query('SELECT d.*, c.dialect FROM datasets d JOIN connections c ON c.id = d.connection_id ORDER BY d.name')).map((r) => view(withParams(r))),
  );

  app.get('/datasets/:id', designers, async (req) => {
    const { row } = await loadWithConnection(parse(idParams, req.params).id);
    return view(withParams(row));
  });

  app.post('/datasets', designers, async (req, reply) => {
    const b = parse(Body, req.body);
    await checkSql(b.sql, b.connectionId);
    const row = await db.one(
      'INSERT INTO datasets (name, description, connection_id, sql, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [b.name, b.description ?? null, b.connectionId, b.sql, req.auth.id],
    );
    const { cfg } = await loadWithConnection(row.id);
    const fields = await describe(row.connection_id ?? b.connectionId, cfg, b.sql);
    if (fields) await db.query('UPDATE datasets SET fields = $2 WHERE id = $1', [row.id, JSON.stringify(fields)]);
    await audit(req, 'create', 'dataset', row.id, { name: b.name });
    return reply.status(201).send(view(withParams((await loadWithConnection(row.id)).row)));
  });

  app.put('/datasets/:id', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    const b = parse(Body, req.body);
    await loadWithConnection(id);
    await checkSql(b.sql, b.connectionId);
    await db.query(
      `UPDATE datasets SET name=$2, description=$3, connection_id=$4, sql=$5, updated_at=now() WHERE id=$1`,
      [id, b.name, b.description ?? null, b.connectionId, b.sql],
    );
    const { row, cfg } = await loadWithConnection(id);
    const fields = await describe(row.connection_id, cfg, b.sql);
    if (fields) await db.query('UPDATE datasets SET fields = $2 WHERE id = $1', [id, JSON.stringify(fields)]);
    await audit(req, 'update', 'dataset', id, { name: b.name });
    return view(withParams((await loadWithConnection(id)).row));
  });

  app.delete('/datasets/:id', designers, async (req, reply) => {
    const { id } = parse(idParams, req.params);
    await loadWithConnection(id);
    await db.query('DELETE FROM datasets WHERE id = $1', [id]); // 409 se houver relatórios
    await audit(req, 'delete', 'dataset', id);
    return reply.status(204).send();
  });

  /** Reconsulta as colunas no banco (após alterar a estrutura das tabelas). */
  app.post('/datasets/:id/describe', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    const { row, cfg } = await loadWithConnection(id);
    const fields = await manager.describe(row.connection_id, cfg, { sql: row.sql }, { timeoutMs: config.queryTimeoutMs });
    await db.query('UPDATE datasets SET fields = $2, updated_at = now() WHERE id = $1', [id, JSON.stringify(fields)]);
    return { fields };
  });

  /** Primeiras linhas com parâmetros de teste (para o designer). */
  app.post('/datasets/:id/preview', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    const b = parse(
      z.object({
        params: z.record(z.unknown()).default({}),
        paramTypes: z.record(z.enum(['string', 'number', 'date', 'boolean'])).default({}),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      req.body,
    );
    const { row, cfg } = await loadWithConnection(id);
    const rows: Record<string, unknown>[] = [];
    const it = manager.query(row.connection_id, cfg, { sql: row.sql, params: b.params, paramTypes: b.paramTypes }, { timeoutMs: config.queryTimeoutMs, maxRows: b.limit + 1 });
    try {
      for await (const r of it) {
        rows.push(r);
        if (rows.length >= b.limit) break; // interromper cancela a consulta
      }
    } finally {
      await it.return(undefined);
    }
    return { rows, truncated: rows.length >= b.limit };
  });
}
