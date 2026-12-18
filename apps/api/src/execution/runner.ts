import { DatasourceError, type DatasourceManager } from '@gabarize/datasources';
import {
  generate, ParameterError, RowLimitError, renderHtml, renderPdf, renderXlsx, resolveParameters, validateTemplate,
  type Row,
} from '@gabarize/engine';
import type { Config } from '../config';
import type { Db } from '../db';
import { toConnectionConfig } from '../routes/connections';

export interface RunnerDeps {
  config: Config;
  db: Db;
  manager: DatasourceManager;
}

export const MIME = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  html: 'text/html; charset=utf-8',
} as const;

export const slug = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'relatorio';

/** Status HTTP para cada código de erro de execução gravado no histórico. */
export const STATUS_FOR_CODE: Record<string, number> = {
  CANCELED: 409, FORBIDDEN_SQL: 422, MISSING_PARAM: 400, INVALID_PARAMETERS: 400, TIMEOUT: 504, ROW_LIMIT: 422, CONNECTION: 502,
  QUEUE_TIMEOUT: 503, QUERY: 422, INVALID_TEMPLATE: 422, FILE_TOO_LARGE: 422, INTERRUPTED: 500, NOT_FOUND: 404, INTERNAL: 500,
};

class Canceled extends Error {}
class Failure extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

function classify(e: unknown): { code: string; message: string } {
  if (e instanceof Failure) return { code: e.code, message: e.message };
  if (e instanceof DatasourceError) return { code: e.code, message: e.message };
  if (e instanceof RowLimitError) return { code: 'ROW_LIMIT', message: e.message };
  if (e instanceof ParameterError) return { code: 'INVALID_PARAMETERS', message: e.message };
  console.error('[execução] erro inesperado:', e);
  return { code: 'INTERNAL', message: 'Erro interno ao gerar o relatório' };
}

/** Interrompe a leitura quando o usuário cancelou. */
async function* cancellable(rows: AsyncIterable<Row>, isCanceled: () => boolean): AsyncGenerator<Row> {
  for await (const r of rows) {
    if (isCanceled()) throw new Canceled();
    yield r;
  }
}

/**
 * Executa uma execução enfileirada. Idempotente: só quem consegue mudar `queued → running` roda.
 * Nunca lança: qualquer falha vira status `error` no histórico.
 */
export async function runExecution({ config, db, manager }: RunnerDeps, executionId: string): Promise<void> {
  const claimed = await db.one(
    `UPDATE executions SET status = 'running', started_at = now(), heartbeat_at = now()
     WHERE id = $1 AND status = 'queued' RETURNING *`,
    [executionId],
  );
  if (!claimed) return; // cancelada antes de começar, ou entrega duplicada

  const finish = (status: 'success' | 'error' | 'canceled', extra: { code?: string; message?: string; rows?: number; bytes?: number } = {}) =>
    db.query(
      `UPDATE executions SET status = $2, error_code = $3, error = $4, row_count = $5, bytes = $6, finished_at = now() WHERE id = $1`,
      [executionId, status, extra.code ?? null, extra.message?.slice(0, 500) ?? null, extra.rows ?? null, extra.bytes ?? null],
    );

  let canceled = false;
  const abort = new AbortController();
  const beat = setInterval(() => {
    db.one('UPDATE executions SET heartbeat_at = now() WHERE id = $1 RETURNING cancel_requested', [executionId])
      .then((r) => {
        if (r?.cancel_requested && !canceled) {
          canceled = true;
          abort.abort(); // cancela a consulta no banco do cliente, não só a leitura
        }
      })
      .catch(() => {});
  }, config.heartbeatMs);

  try {
    if (claimed.cancel_requested) throw new Canceled();
    if (Date.now() - new Date(claimed.enqueued_at).getTime() > config.queueMaxWaitMs) {
      throw new Failure('QUEUE_TIMEOUT', 'A execução esperou tempo demais na fila');
    }

    const ctx = await db.one(
      // a consulta é a da versão executada (v.source); o dataset só vale para versões sem consulta própria
      `SELECT r.name, COALESCE(v.source->>'sql', d.sql) AS sql, c.id AS connection_id, v.template, c.dialect, c.host, c.port, c.database, c.username,
              c.password_enc, c.ssl, c.trust_cert, c.pool_max, c.max_concurrent
       FROM reports r
       JOIN datasets d ON d.id = r.dataset_id
       JOIN report_versions v ON v.report_id = r.id AND v.version = $2
       JOIN connections c ON c.id = COALESCE((v.source->>'connectionId')::uuid, d.connection_id)
       WHERE r.id = $1`,
      [claimed.report_id, claimed.version],
    );
    if (!ctx) throw new Failure('NOT_FOUND', 'O relatório, o dataset ou a versão não existe mais');

    const { template, issues } = validateTemplate(ctx.template);
    if (!template) throw new Failure('INVALID_TEMPLATE', `Template inválido: ${issues[0]?.path}: ${issues[0]?.message}`);
    const params = resolveParameters(template, claimed.params);
    const paramTypes = Object.fromEntries(template.parameters.map((p) => [p.name, p.type]));

    const rows = manager.query(
      ctx.connection_id,
      toConnectionConfig(ctx, config),
      { sql: ctx.sql, params, paramTypes },
      { timeoutMs: config.queryTimeoutMs, maxRows: config.maxRows, signal: abort.signal },
    );
    const generated = await generate(template, cancellable(rows, () => canceled), { params, maxRows: config.maxRows });
    if (canceled) throw new Canceled();

    const format = claimed.format as keyof typeof MIME;
    const body =
      format === 'pdf' ? await renderPdf(generated.document)
      : format === 'xlsx' ? await renderXlsx(generated, ctx.name)
      : Buffer.from(renderHtml(generated.document), 'utf8');
    if (body.length > config.maxFileBytes) {
      throw new Failure('FILE_TOO_LARGE', `O arquivo gerado (${Math.ceil(body.length / 1048576)} MB) excede o limite de ${Math.floor(config.maxFileBytes / 1048576)} MB`);
    }

    await db.tx(async (c) => {
      await c.query(
        `INSERT INTO execution_files (execution_id, mime, filename, size, content) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (execution_id) DO UPDATE SET content = EXCLUDED.content, size = EXCLUDED.size, created_at = now()`,
        [executionId, MIME[format], `${slug(ctx.name)}.${format}`, body.length, body],
      );
      await c.query(
        `UPDATE executions SET status = 'success', row_count = $2, bytes = $3, finished_at = now() WHERE id = $1`,
        [executionId, generated.rowCount, body.length],
      );
    });
  } catch (e) {
    // erro do driver depois de um pedido de cancelamento é consequência dele, não falha do relatório
    if (e instanceof Canceled || canceled) await finish('canceled', { message: 'Cancelada pelo usuário' });
    else await finish('error', classify(e));
  } finally {
    clearInterval(beat);
  }
}
