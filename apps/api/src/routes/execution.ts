import { renderHtml, renderPdf, renderXlsx, generate, resolveParameters, validateTemplate } from '@gabarize/engine';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthUser, Deps } from '../app';
import { forbidden, HttpError, idParams, notFound, parse, uuid } from '../http';
import { toConnectionConfig } from './connections';

const MIME = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  html: 'text/html; charset=utf-8',
} as const;

const slug = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'relatorio';

export function executionRoutes(app: FastifyInstance, { db, config, manager, guard, audit }: Deps) {
  const privileged = (u: AuthUser) => u.role === 'admin' || u.role === 'designer';

  /** Quem pode executar: designer/admin sempre; usuário comum só o publicado e liberado. */
  const canRun = async (u: AuthUser, report: any) => {
    if (privileged(u)) return true;
    if (report.published_version == null) return false;
    if (report.visibility === 'all_users') return true;
    return !!(await db.one('SELECT 1 FROM report_grants WHERE report_id = $1 AND user_id = $2', [report.id, u.id]));
  };

  app.get('/catalog', { preHandler: guard() }, async (req) =>
    db.query(
      `SELECT r.id, r.name, r.description, r.published_version AS version, v.template->'parameters' AS parameters
       FROM reports r JOIN report_versions v ON v.report_id = r.id AND v.version = r.published_version
       WHERE r.published_version IS NOT NULL
         AND ($1 OR r.visibility = 'all_users' OR EXISTS (SELECT 1 FROM report_grants g WHERE g.report_id = r.id AND g.user_id = $2))
       ORDER BY r.name`,
      [privileged(req.auth), req.auth.id],
    ),
  );

  app.post('/reports/:id/execute', { preHandler: guard() }, async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const b = parse(
      z.object({
        params: z.record(z.unknown()).default({}),
        format: z.enum(['pdf', 'xlsx', 'html']).default('pdf'),
        version: z.number().int().min(1).optional(),
      }),
      req.body,
    );

    const report = await db.one(
      `SELECT r.*, d.sql, d.connection_id, c.dialect, c.host, c.port, c.database, c.username, c.password_enc,
              c.ssl, c.trust_cert, c.pool_max, c.max_concurrent
       FROM reports r JOIN datasets d ON d.id = r.dataset_id JOIN connections c ON c.id = d.connection_id WHERE r.id = $1`,
      [id],
    );
    // 404 (e não 403) para quem não pode ver: não revela que o relatório existe
    if (!report || !(await canRun(req.auth, report))) throw notFound('Relatório');
    if (b.version != null && !privileged(req.auth)) throw forbidden('Somente a versão publicada pode ser executada');

    const versionNo = b.version ?? report.published_version ?? (await db.one('SELECT max(version) AS v FROM report_versions WHERE report_id = $1', [id]))?.v;
    const v = await db.one('SELECT template FROM report_versions WHERE report_id = $1 AND version = $2', [id, versionNo]);
    if (!v) throw notFound('Versão');

    const { template, issues } = validateTemplate(v.template);
    if (!template) throw new HttpError(422, 'INVALID_TEMPLATE', 'Template inválido', issues);
    const params = resolveParameters(template, b.params); // 400 se faltar/for inválido, antes de tocar no banco do cliente
    const paramTypes = Object.fromEntries(template.parameters.map((p) => [p.name, p.type]));

    const exec = await db.one(
      `INSERT INTO executions (report_id, report_name, version, user_id, params, format, status)
       VALUES ($1,$2,$3,$4,$5,$6,'running') RETURNING id`,
      [id, report.name, versionNo, req.auth.id, JSON.stringify(params), b.format],
    );
    const t0 = Date.now();
    try {
      const rows = manager.query(
        report.connection_id,
        toConnectionConfig(report, config),
        { sql: report.sql, params, paramTypes },
        { timeoutMs: config.queryTimeoutMs, maxRows: config.maxRows },
      );
      const generated = await generate(template, rows, { params, maxRows: config.maxRows });
      const body =
        b.format === 'pdf' ? await renderPdf(generated.document)
        : b.format === 'xlsx' ? await renderXlsx(generated, report.name)
        : Buffer.from(renderHtml(generated.document), 'utf8');

      await db.query(
        `UPDATE executions SET status = 'success', row_count = $2, bytes = $3, finished_at = now() WHERE id = $1`,
        [exec.id, generated.rowCount, body.length],
      );
      await audit(req, 'execute', 'report', id, { version: versionNo, format: b.format, rows: generated.rowCount, ms: Date.now() - t0 });
      const filename = `${slug(report.name)}.${b.format}`;
      return reply
        .header('Content-Type', MIME[b.format])
        .header('Content-Disposition', `${b.format === 'xlsx' ? 'attachment' : 'inline'}; filename="${filename}"`)
        .header('X-Execution-Id', exec.id)
        .header('X-Row-Count', String(generated.rowCount))
        .send(body);
    } catch (e) {
      await db.query(`UPDATE executions SET status = 'error', error = $2, finished_at = now() WHERE id = $1`, [exec.id, String((e as Error).message).slice(0, 500)]);
      throw e;
    }
  });

  app.get('/executions', { preHandler: guard() }, async (req) => {
    const q = parse(
      z.object({
        reportId: uuid.optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
        offset: z.coerce.number().int().min(0).default(0),
      }),
      req.query,
    );
    return db.query(
      `SELECT e.id, e.report_id AS "reportId", e.report_name AS "reportName", e.version, e.format, e.status, e.row_count AS "rowCount",
              e.bytes, e.error, e.started_at AS "startedAt", e.finished_at AS "finishedAt", e.params, u.name AS "userName"
       FROM executions e LEFT JOIN users u ON u.id = e.user_id
       WHERE ($1 OR e.user_id = $2) AND ($3::uuid IS NULL OR e.report_id = $3)
       ORDER BY e.started_at DESC LIMIT $4 OFFSET $5`,
      [privileged(req.auth), req.auth.id, q.reportId ?? null, q.limit, q.offset],
    );
  });
}
