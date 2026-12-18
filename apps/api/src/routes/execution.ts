import { coerceParameter, generate, renderHtml, resolveParameters, validateTemplate, type Row } from '@gabarize/engine';
import { extractParamNames } from '@gabarize/datasources';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AuthUser, Deps } from '../app';
import { enqueue } from '../execution/queue';
import { STATUS_FOR_CODE } from '../execution/runner';
import { toConnectionConfig } from './connections';
import { forbidden, HttpError, idParams, notFound, parse, uuid } from '../http';

const FINAL = new Set(['success', 'error', 'canceled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const LIST_COLUMNS = `e.id, e.report_id AS "reportId", e.report_name AS "reportName", e.version, e.format, e.status,
  e.row_count AS "rowCount", e.bytes, e.error, e.error_code AS "errorCode", e.params, u.name AS "userName",
  e.enqueued_at AS "enqueuedAt", e.started_at AS "startedAt", e.finished_at AS "finishedAt",
  EXISTS (SELECT 1 FROM execution_files f WHERE f.execution_id = e.id) AS "fileAvailable",
  e.schedule_id IS NOT NULL AS scheduled, e.delivery, e.delivery_error AS "deliveryError"`;

/**
 * Erros cujo texto é nosso. `QUERY`/`CONNECTION` trazem a mensagem do driver do banco (nome de tabela,
 * trecho do SQL, servidor): só o TI vê. Quem executa vê uma frase genérica e o código para informar ao TI.
 */
const OWN_TEXT = new Set(['TIMEOUT', 'ROW_LIMIT', 'CANCELED', 'QUEUE_TIMEOUT', 'INVALID_PARAMETERS', 'MISSING_PARAM', 'FILE_TOO_LARGE', 'INTERRUPTED', 'INVALID_TEMPLATE']);
export function publicError(code: string | null, message: string | null, id: string, privileged: boolean): string | null {
  if (message == null || privileged || (code && OWN_TEXT.has(code))) return message;
  return `Não foi possível gerar o relatório. Informe o código ${id.slice(0, 8)} ao setor de TI.`;
}

export function executionRoutes(app: FastifyInstance, { db, config, manager, boss, guard, audit }: Deps) {
  const privileged = (u: AuthUser) => u.role === 'admin' || u.role === 'designer';

  /** Quem pode executar: designer/admin sempre; usuário comum só o publicado e liberado. */
  const canRun = async (u: AuthUser, report: any) => {
    if (privileged(u)) return true;
    if (report.published_version == null) return false;
    if (report.visibility === 'all_users') return true;
    return !!(await db.one('SELECT 1 FROM report_grants WHERE report_id = $1 AND user_id = $2', [report.id, u.id]));
  };

  /** Execução visível para o dono e para admin/designer; 404 para os demais. */
  const loadVisible = async (id: string, u: AuthUser) => {
    const row = await db.one(`SELECT ${LIST_COLUMNS}, e.user_id AS "ownerId" FROM executions e LEFT JOIN users u ON u.id = e.user_id WHERE e.id = $1`, [id]);
    if (!row || (!privileged(u) && row.ownerId !== u.id)) throw notFound('Execução');
    return row;
  };

  const sendFile = async (reply: FastifyReply, id: string) => {
    const f = await db.one(
      `SELECT f.mime, f.filename, f.content, e.row_count FROM execution_files f JOIN executions e ON e.id = f.execution_id WHERE f.execution_id = $1`,
      [id],
    );
    if (!f) throw new HttpError(410, 'FILE_EXPIRED', 'O arquivo desta execução não está mais disponível; execute novamente');
    return reply
      .header('Content-Type', f.mime)
      .header('Content-Disposition', `${f.mime.startsWith('text/html') || f.mime === 'application/pdf' ? 'inline' : 'attachment'}; filename="${f.filename}"`)
      .header('X-Execution-Id', id)
      .header('X-Row-Count', String(f.row_count ?? 0))
      .send(f.content);
  };

  /** Parâmetros como o usuário final os recebe: a consulta da lista nunca sai; só de quais outros parâmetros ela depende. */
  const publicParameters = (list: any[] | null) =>
    (list ?? []).map(({ lookup, ...p }) => (lookup ? { ...p, lookup: { dependsOn: [...new Set([...String(lookup.sql ?? '').matchAll(/\$[PX]\{(?:[^,}]*,[^,}]*,)?\s*([A-Za-z_]\w*)\s*\}/g)].map((m) => m[1]!))].filter((n) => n !== p.name) } } : p));

  app.get('/catalog', { preHandler: guard() }, async (req) =>
    (await db.query(
      `SELECT r.id, r.name, r.description, r.published_version AS version, v.template->'parameters' AS parameters
       FROM reports r JOIN report_versions v ON v.report_id = r.id AND v.version = r.published_version
       WHERE r.published_version IS NOT NULL
         AND ($1 OR r.visibility = 'all_users' OR EXISTS (SELECT 1 FROM report_grants g WHERE g.report_id = r.id AND g.user_id = $2))
       ORDER BY r.name`,
      [privileged(req.auth), req.auth.id],
    )).map((r: any) => ({ ...r, parameters: publicParameters(r.parameters) })),
  );

  /**
   * Opções de um parâmetro com lista vinda do banco. Quem executa usa a consulta da versão publicada;
   * o designer pode testar o rascunho (template + consulta ainda não salvos).
   */
  app.post('/reports/:id/lookup', { preHandler: guard() }, async (req) => {
    const { id } = parse(idParams, req.params);
    const b = parse(
      z.object({
        parameter: z.string().min(1).max(100),
        params: z.record(z.unknown()).default({}),
        template: z.unknown().optional(),
        source: z.object({ connectionId: uuid, sql: z.string().max(100_000) }).optional(),
      }),
      req.body,
    );
    const report = await db.one('SELECT r.* FROM reports r WHERE r.id = $1', [id]);
    if (!report || !(await canRun(req.auth, report))) throw notFound('Relatório');
    const draft = b.template !== undefined || b.source !== undefined;
    if (draft && !privileged(req.auth)) throw forbidden('Somente a versão publicada pode ser usada');

    let rawTemplate = b.template;
    let connectionId = b.source?.connectionId;
    if (rawTemplate === undefined || connectionId === undefined) {
      const no = report.published_version ?? (await db.one('SELECT max(version) AS v FROM report_versions WHERE report_id = $1', [id]))?.v;
      const v = await db.one(
        `SELECT v.template, c.id AS connection_id
         FROM report_versions v JOIN reports r ON r.id = v.report_id JOIN datasets d ON d.id = r.dataset_id
         JOIN connections c ON c.id = COALESCE((v.source->>'connectionId')::uuid, d.connection_id)
         WHERE v.report_id = $1 AND v.version = $2`,
        [id, no],
      );
      if (!v) throw notFound('Versão');
      rawTemplate ??= v.template;
      connectionId ??= v.connection_id;
    }
    const { template, issues } = validateTemplate(rawTemplate);
    if (!template) throw new HttpError(422, 'INVALID_TEMPLATE', 'Template inválido', issues);
    const def = template.parameters.find((p) => p.name === b.parameter);
    if (!def?.lookup) throw notFound('Lista do parâmetro');

    const conn = await db.one('SELECT * FROM connections WHERE id = $1', [connectionId]);
    if (!conn) throw notFound('Conexão');
    // valores dos parâmetros dos quais a lista depende (já convertidos para o tipo de cada um)
    const needed = extractParamNames(def.lookup.sql, conn.dialect);
    const values: Record<string, unknown> = {};
    const missing: string[] = [];
    for (const name of needed) {
      const dep = template.parameters.find((p) => p.name === name);
      const raw = b.params[name];
      if (!dep || name === def.name || raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0)) { missing.push(name); continue; }
      const r = coerceParameter(dep, raw);
      if ('error' in r) throw new HttpError(400, 'INVALID_PARAMETERS', `${name}: ${r.error}`);
      values[name] = r.value;
    }
    if (missing.length) throw new HttpError(409, 'NEEDS_PARAMS', `Informe antes: ${missing.join(', ')}`, { missing });

    const LIMIT = 1000;
    const rows: Row[] = [];
    let truncated = false;
    for await (const row of manager.query(
      connectionId!, toConnectionConfig(conn, config),
      { sql: def.lookup.sql, params: values, paramTypes: Object.fromEntries(template.parameters.map((p) => [p.name, p.type])) },
      { timeoutMs: Math.min(config.queryTimeoutMs, 20_000), maxRows: LIMIT + 1 },
    )) {
      if (rows.length >= LIMIT) { truncated = true; break; }
      rows.push(row);
    }
    const options = rows.map((row) => {
      const [value, label] = Object.values(row);
      const v = value instanceof Date ? value.toISOString().slice(0, 10) : value;
      return { value: v, label: String(label ?? v ?? '') };
    });
    return { options, truncated };
  });

  /**
   * Enfileira a execução e responde 202 com o id. Com `wait` (segundos), espera o término e já
   * devolve o arquivo se ficar pronto a tempo; senão responde 202 e o cliente consulta depois.
   */
  app.post('/reports/:id/execute', { preHandler: guard() }, async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const b = parse(
      z.object({
        params: z.record(z.unknown()).default({}),
        format: z.enum(['pdf', 'xlsx', 'html']).default('pdf'),
        version: z.number().int().min(1).optional(),
        wait: z.number().min(0).max(60).default(0),
      }),
      req.body,
    );

    const report = await db.one('SELECT r.* FROM reports r WHERE r.id = $1', [id]);
    // 404 (e não 403) para quem não pode ver: não revela que o relatório existe
    if (!report || !(await canRun(req.auth, report))) throw notFound('Relatório');
    if (b.version != null && !privileged(req.auth)) throw forbidden('Somente a versão publicada pode ser executada');

    const versionNo = b.version ?? report.published_version ?? (await db.one('SELECT max(version) AS v FROM report_versions WHERE report_id = $1', [id]))?.v;
    // a conexão vem da consulta da versão (v.source); sem ela, do dataset do relatório
    const v = await db.one(
      `SELECT v.template, c.id AS connection_id, c.max_concurrent
       FROM report_versions v JOIN reports r ON r.id = v.report_id JOIN datasets d ON d.id = r.dataset_id
       JOIN connections c ON c.id = COALESCE((v.source->>'connectionId')::uuid, d.connection_id)
       WHERE v.report_id = $1 AND v.version = $2`,
      [id, versionNo],
    );
    if (!v) throw notFound('Versão');

    const { template, issues } = validateTemplate(v.template);
    if (!template) throw new HttpError(422, 'INVALID_TEMPLATE', 'Template inválido', issues);
    const params = resolveParameters(template, b.params); // 400 imediato, sem ocupar a fila

    const active = await db.one<{ n: number }>(
      `SELECT count(*)::int AS n FROM executions WHERE user_id = $1 AND status IN ('queued', 'running')`, [req.auth.id],
    );
    if (active!.n >= config.maxActivePerUser) {
      throw new HttpError(429, 'TOO_MANY_EXECUTIONS', `Você já tem ${active!.n} execuções em andamento; aguarde alguma terminar`);
    }

    const exec = await db.one(
      `INSERT INTO executions (report_id, report_name, version, user_id, params, format, status)
       VALUES ($1,$2,$3,$4,$5,$6,'queued') RETURNING id`,
      [id, report.name, versionNo, req.auth.id, JSON.stringify(params), b.format],
    );
    try {
      await enqueue(boss, { executionId: exec.id, connectionId: v.connection_id, maxConcurrent: v.max_concurrent });
    } catch (e) {
      await db.query(`UPDATE executions SET status = 'error', error_code = 'INTERNAL', error = 'Fila indisponível', finished_at = now() WHERE id = $1`, [exec.id]);
      throw new HttpError(503, 'QUEUE_UNAVAILABLE', 'Fila de execução indisponível; tente novamente');
    }
    await audit(req, 'execute', 'report', id, { executionId: exec.id, version: versionNo, format: b.format });

    if (b.wait > 0) {
      const deadline = Date.now() + b.wait * 1000;
      while (Date.now() < deadline) {
        const cur = await db.one('SELECT status, error_code, error FROM executions WHERE id = $1', [exec.id]);
        if (cur && FINAL.has(cur.status)) {
          if (cur.status === 'success') return sendFile(reply, exec.id);
          if (cur.status === 'canceled') throw new HttpError(409, 'CANCELED', 'Execução cancelada');
          throw new HttpError(STATUS_FOR_CODE[cur.error_code] ?? 500, cur.error_code ?? 'INTERNAL', publicError(cur.error_code, cur.error ?? 'Falha na execução', exec.id, privileged(req.auth)) ?? 'Falha na execução');
        }
        await sleep(150);
      }
    }
    return reply.status(202).send({ id: exec.id, status: 'queued' });
  });

  /**
   * Preview do designer: roda o template (mesmo não salvo) com dados reais e devolve HTML paginado.
   * Usa o mesmo motor e as mesmas métricas de fonte do PDF, então a paginação é a que sairá no arquivo.
   * Limita as linhas para ser rápido; fora da fila de propósito (uso interativo de poucos usuários de TI).
   */
  app.post('/reports/:id/preview', { preHandler: guard('admin', 'designer') }, async (req) => {
    const { id } = parse(idParams, req.params);
    const b = parse(
      z.object({
        template: z.unknown(),
        params: z.record(z.unknown()).default({}),
        limit: z.number().int().min(1).max(5000).default(500),
        // consulta do rascunho aberto no designer; sem ela, a do dataset do relatório
        source: z.object({ connectionId: uuid, sql: z.string().max(100_000) }).optional(),
      }),
      req.body,
    );
    const def = b.source ?? (await db.one('SELECT d.connection_id AS "connectionId", d.sql FROM reports r JOIN datasets d ON d.id = r.dataset_id WHERE r.id = $1', [id]));
    if (!def) throw notFound('Relatório');
    if (!def.sql.trim()) throw new HttpError(422, 'NO_SOURCE', 'Defina a consulta (conexão e SQL) em “Fonte de dados” antes de visualizar');
    const report = await db.one('SELECT * FROM connections WHERE id = $1', [def.connectionId]);
    if (!report) throw notFound('Conexão');
    report.sql = def.sql; report.connection_id = def.connectionId;
    const { template, issues } = validateTemplate(b.template);
    if (!template) throw new HttpError(422, 'INVALID_TEMPLATE', 'Template inválido', issues);
    const params = resolveParameters(template, b.params);
    const paramTypes = Object.fromEntries(template.parameters.map((p) => [p.name, p.type]));

    let truncated = false;
    const source = manager.query(
      report.connection_id,
      toConnectionConfig(report, config),
      { sql: report.sql, params, paramTypes },
      { timeoutMs: config.queryTimeoutMs, maxRows: b.limit + 1 },
    );
    async function* limited(): AsyncGenerator<Row> {
      let n = 0;
      for await (const row of source) {
        if (++n > b.limit) { truncated = true; return; } // sair do laço cancela a consulta no banco
        yield row;
      }
    }
    const generated = await generate(template, limited(), { params, maxRows: b.limit });
    return { html: renderHtml(generated.document), pageCount: generated.document.pages.length, rowCount: generated.rowCount, truncated };
  });

  app.get('/executions', { preHandler: guard() }, async (req) => {
    const q = parse(
      z.object({
        reportId: uuid.optional(),
        status: z.enum(['queued', 'running', 'success', 'error', 'canceled']).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
        offset: z.coerce.number().int().min(0).default(0),
      }),
      req.query,
    );
    return db.query(
      `SELECT ${LIST_COLUMNS} FROM executions e LEFT JOIN users u ON u.id = e.user_id
       WHERE ($1 OR e.user_id = $2) AND ($3::uuid IS NULL OR e.report_id = $3) AND ($4::text IS NULL OR e.status = $4)
       ORDER BY e.enqueued_at DESC LIMIT $5 OFFSET $6`,
      [privileged(req.auth), req.auth.id, q.reportId ?? null, q.status ?? null, q.limit, q.offset],
    ).then((rows) => rows.map((r: any) => ({ ...r, error: publicError(r.errorCode, r.error, r.id, privileged(req.auth)) })));
  });

  app.get('/executions/:id', { preHandler: guard() }, async (req) => {
    const { ownerId: _o, ...row } = await loadVisible(parse(idParams, req.params).id, req.auth);
    return { ...row, error: publicError(row.errorCode, row.error, row.id, privileged(req.auth)) };
  });

  app.get('/executions/:id/file', { preHandler: guard() }, async (req, reply) => {
    const row = await loadVisible(parse(idParams, req.params).id, req.auth);
    if (row.status !== 'success') {
      throw new HttpError(409, 'NOT_READY', FINAL.has(row.status) ? 'Esta execução não gerou arquivo' : 'A execução ainda não terminou');
    }
    return sendFile(reply, row.id);
  });

  /** Fila: cancela na hora. Rodando: interrompe na próxima linha lida (até alguns segundos). */
  app.post('/executions/:id/cancel', { preHandler: guard() }, async (req) => {
    const { id } = parse(idParams, req.params);
    await loadVisible(id, req.auth);
    const r = await db.one(
      `UPDATE executions SET cancel_requested = true,
              status = CASE WHEN status = 'queued' THEN 'canceled' ELSE status END,
              error = CASE WHEN status = 'queued' THEN 'Cancelada pelo usuário' ELSE error END,
              finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END
       WHERE id = $1 AND status IN ('queued', 'running') RETURNING status`,
      [id],
    );
    if (!r) throw new HttpError(409, 'ALREADY_FINISHED', 'A execução já terminou');
    await audit(req, 'cancel', 'execution', id);
    return { id, status: r.status };
  });
}
