import { randomBytes } from 'node:crypto';
import { extractParamNames } from '@gabarize/datasources';
import { validateTemplate } from '@gabarize/engine';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { HttpError, idParams, notFound, parse, uuid } from '../http';
import { sourceHelpers } from '../source';
import { starterTemplate } from '../starter';

const Meta = z.object({
  name: z.string().min(1).max(150),
  description: z.string().max(1000).nullish(),
  datasetId: uuid,
  visibility: z.enum(['restricted', 'all_users']).default('restricted'),
});

const view = (r: any) => ({
  id: r.id, name: r.name, description: r.description, datasetId: r.dataset_id, visibility: r.visibility,
  publishedVersion: r.published_version, latestVersion: r.latest_version ?? null,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

const SELECT = `SELECT r.*, (SELECT max(version) FROM report_versions v WHERE v.report_id = r.id) AS latest_version FROM reports r`;

const SourceBody = z.object({ connectionId: uuid, sql: z.string().max(100_000).default('') });

export function reportRoutes(app: FastifyInstance, { db, config, manager, guard, audit }: Deps) {
  const designers = { preHandler: guard('admin', 'designer') };
  const { loadWithConnection, checkSql, describe, loadConnection } = sourceHelpers({ db, config, manager });
  const embeddedName = (reportName: string) => `${reportName} · consulta ${randomBytes(4).toString('hex')}`;
  const datasetView = (r: any) => ({
    id: r.id, connectionId: r.connection_id, sql: r.sql, fields: r.fields, embedded: r.embedded,
    parameters: extractParamNames(r.sql, r.dialect ?? 'postgres'),
  });

  const load = async (id: string) => {
    const r = await db.one(`${SELECT} WHERE r.id = $1`, [id]);
    if (!r) throw notFound('Relatório');
    return r;
  };

  /** Valida estrutura e expressões; devolve o template normalizado ou 422 com o caminho de cada erro. */
  const checkTemplate = (input: unknown) => {
    const { template, issues } = validateTemplate(input);
    if (!template) throw new HttpError(422, 'INVALID_TEMPLATE', 'Template inválido', issues);
    return template;
  };

  app.get('/reports', designers, async () => (await db.query(`${SELECT} ORDER BY r.name`)).map(view));

  app.get('/reports/:id', designers, async (req) => view(await load(parse(idParams, req.params).id)));

  app.post('/reports', designers, async (req, reply) => {
    const b = parse(
      Meta.omit({ datasetId: true }).extend({ datasetId: uuid.optional(), source: SourceBody.optional(), template: z.unknown().optional() }),
      req.body,
    );
    if (!b.datasetId && !b.source) throw new HttpError(400, 'BAD_REQUEST', 'Informe a conexão (source) ou um dataset existente');

    // consulta própria: valida e descreve antes de gravar qualquer coisa
    let own: { names: string[]; fields: unknown[]; dialect: string } | undefined;
    if (b.source) {
      const names = await checkSql(b.source.sql, b.source.connectionId);
      const { row, cfg } = await loadConnection(b.source.connectionId);
      own = { names, fields: (await describe(b.source.connectionId, cfg, b.source.sql)) ?? [], dialect: row.dialect };
    }
    const ds = b.datasetId
      ? await db.one('SELECT d.name, d.fields, d.sql, c.dialect FROM datasets d JOIN connections c ON c.id = d.connection_id WHERE d.id = $1', [b.datasetId])
      : { fields: own!.fields, sql: b.source!.sql, dialect: own!.dialect };
    if (!ds) throw notFound('Dataset');
    const template = checkTemplate(b.template ?? starterTemplate(b.name, ds.fields as never, extractParamNames(ds.sql, ds.dialect)));
    const id = await db.tx(async (c) => {
      let datasetId = b.datasetId;
      if (b.source) {
        datasetId = (await c.query(
          'INSERT INTO datasets (name, connection_id, sql, fields, embedded, created_by) VALUES ($1,$2,$3,$4,true,$5) RETURNING id',
          [embeddedName(b.name), b.source.connectionId, b.source.sql, JSON.stringify(own!.fields), req.auth.id],
        )).rows[0].id;
      }
      const r = await c.query(
        'INSERT INTO reports (name, description, dataset_id, visibility, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [b.name, b.description ?? null, datasetId, b.visibility, req.auth.id],
      );
      await c.query(
        `INSERT INTO report_versions (report_id, version, template, comment, created_by) VALUES ($1, 1, $2, 'Versão inicial', $3)`,
        [r.rows[0].id, JSON.stringify(template), req.auth.id],
      );
      return r.rows[0].id as string;
    });
    await audit(req, 'create', 'report', id, { name: b.name, ownQuery: !!b.source });
    return reply.status(201).send(view(await load(id)));
  });

  app.patch('/reports/:id', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    const b = parse(Meta.partial(), req.body);
    await load(id);
    await db.query(
      `UPDATE reports SET name = COALESCE($2, name), description = COALESCE($3, description),
              dataset_id = COALESCE($4, dataset_id), visibility = COALESCE($5, visibility), updated_at = now() WHERE id = $1`,
      [id, b.name ?? null, b.description ?? null, b.datasetId ?? null, b.visibility ?? null],
    );
    await audit(req, 'update', 'report', id, b);
    return view(await load(id));
  });

  app.delete('/reports/:id', designers, async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const report = await load(id);
    await db.tx(async (c) => {
      await c.query('DELETE FROM reports WHERE id = $1', [id]);
      // a consulta própria some com o relatório (a compartilhada continua)
      await c.query('DELETE FROM datasets WHERE id = $1 AND embedded AND NOT EXISTS (SELECT 1 FROM reports WHERE dataset_id = $1)', [report.dataset_id]);
    });
    await audit(req, 'delete', 'report', id);
    return reply.status(204).send();
  });

  // ---------- fonte de dados (conexão + SQL) do relatório ----------

  const reportDataset = async (reportId: string) => {
    const report = await load(reportId);
    const { row } = await loadWithConnection(report.dataset_id);
    const others = (await db.one<{ n: number }>('SELECT count(*)::int AS n FROM reports WHERE dataset_id = $1 AND id <> $2', [report.dataset_id, reportId]))!.n;
    return { report, row, others };
  };

  app.get('/reports/:id/source', designers, async (req) => {
    const { row, others } = await reportDataset(parse(idParams, req.params).id);
    return { ...datasetView(row), datasetName: row.embedded ? null : row.name, sharedWith: row.embedded ? 0 : others };
  });

  /**
   * Define conexão e SQL do relatório. Consulta própria: atualiza no lugar. Dataset compartilhado: pede `mode`
   * — 'own' cria uma consulta própria só deste relatório; 'shared' altera o dataset para todos os relatórios que o usam.
   */
  app.put('/reports/:id/source', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    const b = parse(SourceBody.extend({ mode: z.enum(['own', 'shared']).optional() }), req.body);
    const { report, row, others } = await reportDataset(id);
    if (!row.embedded && !b.mode && others > 0) {
      throw new HttpError(409, 'SHARED_DATASET', `Este relatório usa o dataset “${row.name}”, compartilhado com mais ${others} relatório(s). Escolha: criar uma consulta própria ou alterar para todos.`, { sharedWith: others });
    }
    await checkSql(b.sql, b.connectionId);
    const { cfg } = await loadConnection(b.connectionId);
    const described = await describe(b.connectionId, cfg, b.sql);
    const fields = described ?? [];
    let datasetId = report.dataset_id as string;
    await db.tx(async (c) => {
      if (!row.embedded && b.mode === 'own') {
        datasetId = (await c.query(
          'INSERT INTO datasets (name, connection_id, sql, fields, embedded, created_by) VALUES ($1,$2,$3,$4,true,$5) RETURNING id',
          [embeddedName(report.name), b.connectionId, b.sql, JSON.stringify(fields), req.auth.id],
        )).rows[0].id;
        await c.query('UPDATE reports SET dataset_id = $2, updated_at = now() WHERE id = $1', [id, datasetId]);
      } else {
        await c.query('UPDATE datasets SET connection_id = $2, sql = $3, fields = $4, updated_at = now() WHERE id = $1', [datasetId, b.connectionId, b.sql, JSON.stringify(fields)]);
      }
    });
    await audit(req, 'update_source', 'report', id, { connectionId: b.connectionId, mode: b.mode ?? 'own-query' });
    const { row: after } = await loadWithConnection(datasetId);
    return { ...datasetView(after), datasetName: after.embedded ? null : after.name, sharedWith: 0, describeFailed: !described };
  });

  /** Testa conexão + SQL ainda não salvos: campos, parâmetros e as primeiras linhas. */
  app.post('/source/preview', designers, async (req) => {
    const b = parse(
      SourceBody.extend({
        params: z.record(z.unknown()).default({}),
        paramTypes: z.record(z.enum(['string', 'number', 'date', 'boolean'])).default({}),
        limit: z.number().int().min(1).max(100).default(20),
      }),
      req.body,
    );
    if (!b.sql.trim()) throw new HttpError(400, 'BAD_REQUEST', 'Escreva a consulta SQL');
    const names = await checkSql(b.sql, b.connectionId);
    const { row, cfg } = await loadConnection(b.connectionId);
    const fields = await manager.describe(b.connectionId, cfg, { sql: b.sql }, { timeoutMs: config.queryTimeoutMs });
    const rows: Record<string, unknown>[] = [];
    const it = manager.query(b.connectionId, cfg, { sql: b.sql, params: b.params, paramTypes: b.paramTypes }, { timeoutMs: config.queryTimeoutMs, maxRows: b.limit + 1 });
    try {
      for await (const r of it) { rows.push(r); if (rows.length >= b.limit) break; }
    } finally { await it.return(undefined); }
    return { fields, parameters: names, dialect: row.dialect, rows, truncated: rows.length >= b.limit };
  });

  // ---------- versões ----------

  app.get('/reports/:id/versions', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    await load(id);
    return db.query(
      `SELECT v.version, v.comment, v.created_at AS "createdAt", u.name AS "createdBy"
       FROM report_versions v LEFT JOIN users u ON u.id = v.created_by WHERE v.report_id = $1 ORDER BY v.version DESC`,
      [id],
    );
  });

  app.get('/reports/:id/versions/:version', designers, async (req) => {
    const { id, version } = parse(z.object({ id: uuid, version: z.coerce.number().int().min(1) }), req.params);
    const v = await db.one('SELECT version, template, comment, created_at FROM report_versions WHERE report_id = $1 AND version = $2', [id, version]);
    if (!v) throw notFound('Versão');
    return v;
  });

  /** Salvar no designer = nova versão (rascunho). Só vira o que os usuários executam ao publicar. */
  app.post('/reports/:id/versions', designers, async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const b = parse(z.object({ template: z.unknown(), comment: z.string().max(300).optional() }), req.body);
    await load(id);
    const template = checkTemplate(b.template);
    const version = await db.tx(async (c) => {
      await c.query('SELECT id FROM reports WHERE id = $1 FOR UPDATE', [id]); // serializa versões concorrentes
      const next = (await c.query('SELECT coalesce(max(version), 0) + 1 AS n FROM report_versions WHERE report_id = $1', [id])).rows[0].n;
      await c.query(
        'INSERT INTO report_versions (report_id, version, template, comment, created_by) VALUES ($1,$2,$3,$4,$5)',
        [id, next, JSON.stringify(template), b.comment ?? null, req.auth.id],
      );
      await c.query('UPDATE reports SET updated_at = now() WHERE id = $1', [id]);
      return next as number;
    });
    await audit(req, 'save_version', 'report', id, { version });
    return reply.status(201).send({ version });
  });

  app.post('/reports/:id/publish', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    const { version } = parse(z.object({ version: z.number().int().min(1) }), req.body);
    const report = await load(id);
    const v = await db.one('SELECT template FROM report_versions WHERE report_id = $1 AND version = $2', [id, version]);
    if (!v) throw notFound('Versão');
    const ds = await db.one('SELECT d.sql, c.dialect FROM datasets d JOIN connections c ON c.id = d.connection_id WHERE d.id = $1', [report.dataset_id]);
    if (!ds.sql.trim()) throw new HttpError(422, 'NO_SOURCE', 'Defina a consulta (conexão e SQL) do relatório antes de publicar');
    // todo $P{x} do SQL precisa existir como parâmetro do relatório, senão a execução falharia
    const declared = new Set<string>((v.template.parameters ?? []).map((p: { name: string }) => p.name));
    const missing = extractParamNames(ds.sql, ds.dialect).filter((n) => !declared.has(n));
    if (missing.length) {
      throw new HttpError(422, 'MISSING_PARAMETERS', `O SQL do dataset usa parâmetros não declarados no relatório: ${missing.join(', ')}`, { missing });
    }
    await db.query('UPDATE reports SET published_version = $2, updated_at = now() WHERE id = $1', [id, version]);
    await audit(req, 'publish', 'report', id, { version });
    return view(await load(id));
  });

  app.post('/reports/:id/unpublish', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    await load(id);
    await db.query('UPDATE reports SET published_version = NULL, updated_at = now() WHERE id = $1', [id]);
    await audit(req, 'unpublish', 'report', id);
    return view(await load(id));
  });

  // ---------- permissões ----------

  app.get('/reports/:id/grants', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    await load(id);
    return db.query(
      'SELECT u.id, u.name, u.email FROM report_grants g JOIN users u ON u.id = g.user_id WHERE g.report_id = $1 ORDER BY u.name',
      [id],
    );
  });

  app.put('/reports/:id/grants', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    const { userIds } = parse(z.object({ userIds: z.array(uuid).max(5000) }), req.body);
    await load(id);
    await db.tx(async (c) => {
      await c.query('DELETE FROM report_grants WHERE report_id = $1', [id]);
      if (userIds.length) {
        await c.query('INSERT INTO report_grants (report_id, user_id) SELECT $1, unnest($2::uuid[])', [id, userIds]);
      }
    });
    await audit(req, 'set_grants', 'report', id, { count: userIds.length });
    return { userIds };
  });
}
