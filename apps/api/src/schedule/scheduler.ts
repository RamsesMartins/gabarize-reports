import { resolveParameters, validateTemplate, ParameterError } from '@gabarize/engine';
import { CronExpressionParser } from 'cron-parser';
import type { PgBoss } from 'pg-boss';
import type { Config } from '../config';
import type { Db } from '../db';
import { enqueue } from '../execution/queue';
import { disallowedRecipients, MailError, sendMail } from './mail';
import { RelativeDateError, resolveScheduleParams } from './dates';

export class ScheduleError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

export const validTimezone = (tz: string) => {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
};

/** Próxima ocorrência depois de `from`. Lança ScheduleError se o cron for inválido. */
export function nextRun(cron: string, timezone: string, from = new Date()): Date {
  try {
    return CronExpressionParser.parse(cron, { tz: timezone, currentDate: from }).next().toDate();
  } catch (e) {
    throw new ScheduleError('INVALID_CRON', `Recorrência inválida: ${(e as Error).message}`);
  }
}

/** Próximas `n` ocorrências (para mostrar ao usuário) e o menor intervalo entre elas. */
export function upcoming(cron: string, timezone: string, n = 5, from = new Date()): { times: Date[]; minGapSec: number } {
  let it;
  try { it = CronExpressionParser.parse(cron, { tz: timezone, currentDate: from }); }
  catch (e) { throw new ScheduleError('INVALID_CRON', `Recorrência inválida: ${(e as Error).message}`); }
  const times = Array.from({ length: n }, () => it.next().toDate());
  const gaps = times.slice(1).map((t, i) => (t.getTime() - times[i]!.getTime()) / 1000);
  return { times, minGapSec: gaps.length ? Math.min(...gaps) : Infinity };
}

interface FireDeps { config: Config; db: Db; boss: PgBoss }

const setStatus = (db: Db, id: string, status: string, error: string | null, ranAt?: Date) =>
  db.query(
    `UPDATE schedules SET last_status = $2, last_error = $3, last_run_at = COALESCE($4, last_run_at), updated_at = now() WHERE id = $1`,
    [id, status, error?.slice(0, 500) ?? null, ranAt ?? null],
  );

/**
 * Cria a execução do agendamento (versão PUBLICADA, em nome do dono) e a coloca na fila.
 * Datas relativas são resolvidas agora, no fuso do agendamento.
 */
export async function fireSchedule({ config, db, boss }: FireDeps, s: any, now = new Date()): Promise<string> {
  const fail = async (code: string, message: string): Promise<never> => {
    await setStatus(db, s.id, 'error', message, now);
    throw new ScheduleError(code, message);
  };
  if (!config.smtp) return fail('SMTP_NOT_CONFIGURED', 'O envio de e-mail não está configurado nesta instalação');
  const owner = await db.one('SELECT id, active FROM users WHERE id = $1', [s.owner_id]);
  if (!owner?.active) return fail('OWNER_INACTIVE', 'O usuário dono deste agendamento está desativado');

  const report = await db.one('SELECT id, name, published_version FROM reports WHERE id = $1', [s.report_id]);
  if (!report) return fail('NOT_FOUND', 'Relatório não encontrado');
  if (report.published_version == null) return fail('NOT_PUBLISHED', 'O relatório não está publicado');

  const v = await db.one(
    `SELECT v.template, c.id AS connection_id, c.max_concurrent
     FROM report_versions v JOIN reports r ON r.id = v.report_id JOIN datasets d ON d.id = r.dataset_id
     JOIN connections c ON c.id = COALESCE((v.source->>'connectionId')::uuid, d.connection_id)
     WHERE v.report_id = $1 AND v.version = $2`,
    [report.id, report.published_version],
  );
  if (!v) return fail('NOT_FOUND', 'Versão publicada não encontrada');
  const { template } = validateTemplate(v.template);
  if (!template) return fail('INVALID_TEMPLATE', 'O template publicado é inválido');

  let params: Record<string, unknown>;
  try {
    params = resolveParameters(template, resolveScheduleParams(template.parameters, s.params, s.timezone, now));
  } catch (e) {
    if (e instanceof ParameterError || e instanceof RelativeDateError) return fail('INVALID_PARAMETERS', e.message);
    throw e;
  }

  const exec = await db.one(
    `INSERT INTO executions (report_id, report_name, version, user_id, params, format, status, schedule_id)
     VALUES ($1,$2,$3,$4,$5,$6,'queued',$7) RETURNING id`,
    [report.id, report.name, report.published_version, s.owner_id, JSON.stringify(params), s.format, s.id],
  );
  try {
    await enqueue(boss, { executionId: exec.id, connectionId: v.connection_id, maxConcurrent: v.max_concurrent });
  } catch {
    await db.query(`UPDATE executions SET status = 'error', error_code = 'INTERNAL', error = 'Fila indisponível', finished_at = now() WHERE id = $1`, [exec.id]);
    return fail('QUEUE_UNAVAILABLE', 'Fila de execução indisponível');
  }
  await setStatus(db, s.id, 'running', null, now);
  return exec.id as string;
}

/**
 * Dispara os agendamentos vencidos. Seguro com várias instâncias: cada linha é travada (SKIP LOCKED)
 * e a próxima ocorrência é gravada antes do disparo — falhar não faz repetir o disparo.
 * Disparos perdidos enquanto o servidor estava parado rodam uma vez, se forem recentes (até 6 h).
 */
export async function tickSchedules(deps: FireDeps, now = new Date()): Promise<number> {
  const { db } = deps;
  const due: any[] = await db.tx(async (c) => {
    const rows = (await c.query(
      `SELECT * FROM schedules WHERE enabled AND next_run_at <= $1 ORDER BY next_run_at LIMIT 20 FOR UPDATE SKIP LOCKED`, [now],
    )).rows;
    for (const s of rows) {
      let next: Date | null = null;
      try { next = nextRun(s.cron, s.timezone, now); } catch { /* cron corrompido: desliga abaixo */ }
      await c.query('UPDATE schedules SET next_run_at = $2, enabled = $3 WHERE id = $1', [s.id, next, next !== null]);
    }
    return rows;
  });
  let fired = 0;
  for (const s of due) {
    if (now.getTime() - new Date(s.next_run_at).getTime() > 6 * 3600_000) {
      await setStatus(db, s.id, 'skipped', 'Disparo perdido (servidor parado por mais de 6 h)');
      continue;
    }
    try { await fireSchedule(deps, s, now); fired++; } catch (e) {
      if (!(e instanceof ScheduleError)) console.error('[agendador]', s.id, e);
    }
  }
  return fired;
}

/** Agendador embutido: confere de tempos em tempos. Devolve a função que o para. */
export function startScheduler(deps: FireDeps): () => void {
  const tick = () => tickSchedules(deps).catch((e) => console.error('[agendador]', e));
  void tick();
  const timer = setInterval(tick, deps.config.scheduleTickMs);
  timer.unref();
  return () => clearInterval(timer);
}

const brDate = (d: Date, tz: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(d);

/**
 * Depois que uma execução agendada termina: manda o arquivo por e-mail (sucesso) ou avisa o dono (falha).
 * O resultado fica em `executions.delivery` e em `schedules.last_status`.
 */
export async function deliverScheduled({ config, db }: { config: Config; db: Db }, executionId: string): Promise<void> {
  const e = await db.one(
    `SELECT e.id, e.status, e.error, e.row_count, e.version, e.finished_at, e.schedule_id, e.report_name,
            s.name AS schedule_name, s.recipients, s.subject, s.message, s.timezone, s.owner_id, u.email AS owner_email
     FROM executions e JOIN schedules s ON s.id = e.schedule_id JOIN users u ON u.id = s.owner_id WHERE e.id = $1`,
    [executionId],
  );
  if (!e) return;
  const finish = async (delivery: 'sent' | 'failed' | 'skipped', error: string | null, status: string) => {
    await db.query('UPDATE executions SET delivery = $2, delivery_error = $3 WHERE id = $1', [executionId, delivery, error?.slice(0, 500) ?? null]);
    await setStatus(db, e.schedule_id, status, error);
  };

  if (e.status !== 'success') {
    const why = e.status === 'canceled' ? 'A execução foi cancelada' : e.error ?? 'Falha na execução';
    await finish('skipped', why, e.status === 'canceled' ? 'canceled' : 'error');
    // quem criou o agendamento precisa saber que o relatório não saiu
    await sendMail(config, {
      to: [e.owner_email],
      subject: `Falha no agendamento “${e.schedule_name}”`,
      text: `O relatório “${e.report_name}” não foi gerado no horário agendado.\n\nMotivo: ${why}\n\nNenhum e-mail foi enviado aos destinatários.`,
    }).catch(() => {});
    return;
  }

  try {
    const f = await db.one('SELECT filename, mime, size, content FROM execution_files WHERE execution_id = $1', [executionId]);
    if (!f) throw new MailError('SEND_FAILED', 'O arquivo gerado não está mais disponível');
    if (f.size > config.mailMaxBytes) {
      throw new MailError('SEND_FAILED', `O arquivo (${Math.ceil(f.size / 1048576)} MB) excede o limite do e-mail (${Math.floor(config.mailMaxBytes / 1048576)} MB)`);
    }
    const when = brDate(new Date(e.finished_at ?? Date.now()), e.timezone);
    await sendMail(config, {
      to: e.recipients,
      subject: e.subject?.trim() || `${e.report_name} — ${when.split(',')[0]}`,
      text: `${e.message?.trim() ? `${e.message.trim()}\n\n` : ''}Relatório: ${e.report_name} (versão ${e.version})\nGerado em: ${when}\nLinhas: ${e.row_count ?? 0}\n\nEnviado automaticamente pelo Gabarize Reports (agendamento “${e.schedule_name}”).`,
      attachments: [{ filename: f.filename, content: f.content, contentType: f.mime }],
    });
    await finish('sent', null, 'sent');
  } catch (err) {
    await finish('failed', (err as Error).message, 'error');
  }
}

export { disallowedRecipients };
