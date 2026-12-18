import { ParameterError, resolveParameters, validateTemplate } from '@gabarize/engine';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { HttpError, idParams, notFound, parse, uuid } from '../http';
import { RELATIVE_DATES, RelativeDateError, resolveScheduleParams } from '../schedule/dates';
import { disallowedRecipients, MailError, sendMail } from '../schedule/mail';
import { fireSchedule, nextRun, ScheduleError, upcoming, validTimezone } from '../schedule/scheduler';

const COLUMNS = `s.id, s.report_id AS "reportId", r.name AS "reportName", s.name, s.cron, s.timezone, s.params, s.format,
  s.recipients, s.subject, s.message, s.enabled, s.owner_id AS "ownerId", u.name AS "ownerName",
  s.next_run_at AS "nextRunAt", s.last_run_at AS "lastRunAt", s.last_status AS "lastStatus", s.last_error AS "lastError",
  s.created_at AS "createdAt", r.published_version IS NOT NULL AS "reportPublished"`;
const FROM = 'FROM schedules s JOIN reports r ON r.id = s.report_id JOIN users u ON u.id = s.owner_id';

export function scheduleRoutes(app: FastifyInstance, { db, config, boss, guard, audit }: Deps) {
  const designers = { preHandler: guard('admin', 'designer') };

  const body = z.object({
    reportId: uuid,
    name: z.string().trim().min(1).max(120),
    cron: z.string().trim().min(9).max(100),
    timezone: z.string().max(60).optional(),
    params: z.record(z.unknown()).default({}),
    format: z.enum(['pdf', 'xlsx']).default('pdf'),
    recipients: z.array(z.string().trim().toLowerCase().email().max(254)).min(1, 'Informe ao menos um destinatário').max(50),
    subject: z.string().trim().max(200).optional(),
    message: z.string().trim().max(2000).optional(),
    enabled: z.boolean().default(true),
  });

  /** Valida tudo o que pode ser conferido agora e devolve os valores normalizados. */
  const check = async (b: z.infer<typeof body>) => {
    const timezone = b.timezone ?? config.timezone;
    if (!validTimezone(timezone)) throw new HttpError(400, 'BAD_REQUEST', `Fuso horário inválido: ${timezone}`);
    const { minGapSec } = upcoming(b.cron, timezone, 3);
    if (minGapSec < config.scheduleMinIntervalSec) {
      throw new HttpError(422, 'TOO_FREQUENT', `O intervalo mínimo entre envios é de ${Math.round(config.scheduleMinIntervalSec / 60)} minutos`);
    }
    const recipients = [...new Set(b.recipients)];
    const blocked = disallowedRecipients(config, recipients);
    if (blocked.length) throw new HttpError(422, 'RECIPIENT_NOT_ALLOWED', `Destinatário fora dos domínios permitidos: ${blocked.join(', ')}`, { blocked });

    const report = await db.one('SELECT id, published_version FROM reports WHERE id = $1', [b.reportId]);
    if (!report) throw notFound('Relatório');
    if (report.published_version == null) throw new HttpError(422, 'NOT_PUBLISHED', 'Publique o relatório antes de agendar');
    const v = await db.one('SELECT template FROM report_versions WHERE report_id = $1 AND version = $2', [report.id, report.published_version]);
    const { template } = validateTemplate(v?.template);
    if (!template) throw new HttpError(422, 'INVALID_TEMPLATE', 'O template publicado é inválido');
    try {
      resolveParameters(template, resolveScheduleParams(template.parameters, b.params, timezone));
    } catch (e) {
      if (e instanceof ParameterError || e instanceof RelativeDateError) throw new HttpError(400, 'INVALID_PARAMETERS', e.message);
      throw e;
    }
    return { timezone, recipients };
  };

  const view = async (id: string) => {
    const r = await db.one(`SELECT ${COLUMNS} ${FROM} WHERE s.id = $1`, [id]);
    if (!r) throw notFound('Agendamento');
    return r;
  };

  /** O que a tela precisa para orientar: o envio está configurado? quais datas relativas existem? */
  app.get('/schedules/config', designers, async () => ({
    smtpConfigured: !!config.smtp,
    allowedDomains: config.smtp?.allowedDomains ?? [],
    timezone: config.timezone,
    minIntervalMinutes: Math.round(config.scheduleMinIntervalSec / 60),
    relativeDates: Object.entries(RELATIVE_DATES).map(([value, label]) => ({ value, label })),
  }));

  app.get('/schedules', designers, async () => db.query(`SELECT ${COLUMNS} ${FROM} ORDER BY r.name, s.name`));

  /** Próximos horários de uma recorrência (a tela mostra antes de salvar). */
  app.post('/schedules/preview', designers, async (req) => {
    const b = parse(z.object({ cron: z.string().trim().min(9).max(100), timezone: z.string().max(60).optional() }), req.body);
    const timezone = b.timezone ?? config.timezone;
    if (!validTimezone(timezone)) throw new HttpError(400, 'BAD_REQUEST', `Fuso horário inválido: ${timezone}`);
    try { return { times: upcoming(b.cron, timezone, 5).times }; }
    catch (e) { if (e instanceof ScheduleError) throw new HttpError(422, e.code, e.message); throw e; }
  });

  /** Envia um e-mail simples para conferir o SMTP. Só administrador. */
  app.post('/schedules/test-email', { preHandler: guard('admin') }, async (req) => {
    const { to } = parse(z.object({ to: z.string().trim().toLowerCase().email() }), req.body);
    try {
      await sendMail(config, { to: [to], subject: 'Teste do Gabarize Reports', text: 'Se você recebeu esta mensagem, o envio de e-mail está funcionando.' });
    } catch (e) {
      if (e instanceof MailError) throw new HttpError(e.code === 'SMTP_NOT_CONFIGURED' ? 409 : 422, e.code, e.message);
      throw e;
    }
    await audit(req, 'test_email', 'schedule', undefined, { to });
    return { ok: true };
  });

  const wrap = async <T>(fn: () => Promise<T>) => {
    try { return await fn(); } catch (e) {
      if (e instanceof ScheduleError) throw new HttpError(e.code === 'INVALID_CRON' ? 422 : 409, e.code, e.message);
      throw e;
    }
  };

  app.post('/schedules', designers, async (req, reply) => wrap(async () => {
    const b = parse(body, req.body);
    const { timezone, recipients } = await check(b);
    const next = b.enabled ? nextRun(b.cron, timezone) : null;
    const row = await db.one(
      `INSERT INTO schedules (report_id, name, cron, timezone, params, format, recipients, subject, message, enabled, owner_id, next_run_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [b.reportId, b.name, b.cron, timezone, JSON.stringify(b.params), b.format, recipients, b.subject || null, b.message || null, b.enabled, req.auth.id, next],
    );
    await audit(req, 'create', 'schedule', row.id, { reportId: b.reportId, cron: b.cron, recipients: recipients.length });
    return reply.status(201).send(await view(row.id));
  }));

  app.put('/schedules/:id', designers, async (req) => wrap(async () => {
    const { id } = parse(idParams, req.params);
    const b = parse(body, req.body);
    if (!(await db.one('SELECT 1 FROM schedules WHERE id = $1', [id]))) throw notFound('Agendamento');
    const { timezone, recipients } = await check(b);
    const next = b.enabled ? nextRun(b.cron, timezone) : null;
    await db.query(
      `UPDATE schedules SET report_id=$2, name=$3, cron=$4, timezone=$5, params=$6, format=$7, recipients=$8, subject=$9, message=$10,
              enabled=$11, next_run_at=$12, updated_at=now() WHERE id=$1`,
      [id, b.reportId, b.name, b.cron, timezone, JSON.stringify(b.params), b.format, recipients, b.subject || null, b.message || null, b.enabled, next],
    );
    await audit(req, 'update', 'schedule', id, { cron: b.cron, enabled: b.enabled, recipients: recipients.length });
    return view(id);
  }));

  app.delete('/schedules/:id', designers, async (req, reply) => {
    const { id } = parse(idParams, req.params);
    if (!(await db.one('SELECT 1 FROM schedules WHERE id = $1', [id]))) throw notFound('Agendamento');
    await db.query('DELETE FROM schedules WHERE id = $1', [id]);
    await audit(req, 'delete', 'schedule', id);
    return reply.status(204).send();
  });

  /** "Enviar agora": roda já, com os mesmos parâmetros, e envia aos destinatários. Não altera a recorrência. */
  app.post('/schedules/:id/run', designers, async (req, reply) => wrap(async () => {
    const { id } = parse(idParams, req.params);
    const s = await db.one('SELECT * FROM schedules WHERE id = $1', [id]);
    if (!s) throw notFound('Agendamento');
    const executionId = await fireSchedule({ config, db, boss }, s);
    await audit(req, 'run_now', 'schedule', id, { executionId });
    return reply.status(202).send({ executionId });
  }));
}
