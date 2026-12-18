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
  const { checkSql, describe, loadConnection } = sourceHelpers({ db, config, manager });
  const embeddedName = (reportName: string) => `${reportName} · consulta ${randomBytes(4).toString('hex')}`;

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

  /** A consulta de cada lista de opções: SELECT seguro, usando só OUTROS parâmetros declarados, sem ciclos entre listas. */
  const checkLookups = async (template: ReturnType<typeof checkTemplate>, connectionId: string) => {
    const declared = new Set(template.parameters.map((p) => p.name));
    const deps = new Map<string, string[]>();
    for (const p of template.parameters) {
      if (!p.lookup) continue;
      const bad = (message: string, details?: unknown) => new HttpError(422, 'INVALID_LOOKUP', `Lista do parâmetro “${p.name}”: ${message}`, details);
      if (!p.lookup.sql.trim()) throw bad('escreva a consulta ou remova a lista');
      const names = await checkSql(p.lookup.sql, connectionId); // 422 se não for SELECT seguro
      const unknown = names.filter((n) => !declared.has(n));
      if (unknown.length) throw bad(`usa parâmetros que não existem: ${unknown.join(', ')}`, { unknown });
      if (names.includes(p.name)) throw bad('não pode depender do próprio valor');
      deps.set(p.name, names);
    }
    const visiting = new Set<string>(), done = new Set<string>();
    const visit = (n: string, path: string[]) => {
      if (done.has(n)) return;
      if (visiting.has(n)) throw new HttpError(422, 'INVALID_LOOKUP', `Listas dependem umas das outras em ciclo: ${[...path, n].join(' → ')}`);
      visiting.add(n);
      for (const d of deps.get(n) ?? []) visit(d, [...path, n]);
      visiting.delete(n); done.add(n);
    };
    for (const n of deps.keys()) visit(n, []);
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
        `INSERT INTO report_versions (report_id, version, template, source, comment, created_by) VALUES ($1, 1, $2, $3, 'Versão inicial', $4)`,
        [r.rows[0].id, JSON.stringify(template), b.source ? JSON.stringify(b.source) : null, req.auth.id],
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

  // ---------- fonte de dados (conexão + SQL): vive dentro de cada versão ----------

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
    const v = await db.one(
      `SELECT v.version, v.template, v.comment, v.created_at,
              COALESCE((v.source->>'connectionId')::uuid, d.connection_id) AS "connectionId", COALESCE(v.source->>'sql', d.sql) AS sql,
              (v.source IS NULL AND NOT d.embedded) AS "fromDataset", d.name AS "datasetName"
       FROM report_versions v JOIN reports r ON r.id = v.report_id JOIN datasets d ON d.id = r.dataset_id
       WHERE v.report_id = $1 AND v.version = $2`,
      [id, version],
    );
    if (!v) throw notFound('Versão');
    // `source` = a consulta que esta versão executa; `datasetName` só quando ela vem de um dataset compartilhado
    return {
      version: v.version, template: v.template, comment: v.comment, created_at: v.created_at,
      source: { connectionId: v.connectionId, sql: v.sql, datasetName: v.fromDataset ? v.datasetName : null },
    };
  });

  /** Salvar no designer = nova versão (rascunho). Só vira o que os usuários executam ao publicar. */
  app.post('/reports/:id/versions', designers, async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const b = parse(z.object({ template: z.unknown(), comment: z.string().max(300).optional(), source: SourceBody.optional() }), req.body);
    await load(id);
    const template = checkTemplate(b.template);
    if (b.source) await checkSql(b.source.sql, b.source.connectionId); // 422 se não for um SELECT seguro; 404 se a conexão não existe
    const lookupConn = b.source?.connectionId ?? (await db.one('SELECT d.connection_id AS id FROM reports r JOIN datasets d ON d.id = r.dataset_id WHERE r.id = $1', [id]))?.id;
    if (lookupConn) await checkLookups(template, lookupConn);
    const version = await db.tx(async (c) => {
      await c.query('SELECT id FROM reports WHERE id = $1 FOR UPDATE', [id]); // serializa versões concorrentes
      const next = (await c.query('SELECT coalesce(max(version), 0) + 1 AS n FROM report_versions WHERE report_id = $1', [id])).rows[0].n;
      await c.query(
        'INSERT INTO report_versions (report_id, version, template, source, comment, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, next, JSON.stringify(template), b.source ? JSON.stringify(b.source) : null, b.comment ?? null, req.auth.id],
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
    await load(id); // 404 se não existir
    // valida a consulta DA VERSÃO que vai ser publicada
    const v = await db.one(
      `SELECT v.template, COALESCE(v.source->>'sql', d.sql) AS sql, c.dialect
       FROM report_versions v JOIN reports r ON r.id = v.report_id JOIN datasets d ON d.id = r.dataset_id
       JOIN connections c ON c.id = COALESCE((v.source->>'connectionId')::uuid, d.connection_id)
       WHERE v.report_id = $1 AND v.version = $2`,
      [id, version],
    );
    if (!v) throw notFound('Versão');
    const ds = { sql: v.sql as string, dialect: v.dialect };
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
