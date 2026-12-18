import { simpleParser, type ParsedMail } from 'mailparser';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveRelativeDate } from '../src/schedule/dates';
import { tickSchedules } from '../src/schedule/scheduler';
import { ADMIN_PASSWORD, seedCustomerData, startApp } from './helpers';

const DB = { dialect: 'postgres', host: '127.0.0.1', port: 55433, database: 'gz', username: 'gz', password: 'gz_pass' };
const SQL = 'SELECT regiao FROM public.gz_sales WHERE dt >= $P{ini} ORDER BY id';
const TEMPLATE = {
  schemaVersion: 1, name: 'Agendado', fields: [{ name: 'regiao', type: 'string' }],
  parameters: [{ name: 'ini', type: 'date', required: true }],
  bands: { detail: { height: 14, elements: [{ type: 'text', x: 0, y: 0, width: 200, height: 14, text: '{{ F.regiao }}' }] } },
};

let t: Awaited<ReturnType<typeof startApp>>;
let mail: SMTPServer, smtpPort: number;
const inbox: ParsedMail[] = [];
let designer: string, viewer: string, admin: string, reportId: string, unpublishedId: string, scheduleId: string;

const smtp = (over: object = {}) => ({ host: '127.0.0.1', port: smtpPort, secure: false, from: 'Gabarize <rel@gz.test>', allowedDomains: [] as string[], ...over });
const waitMail = async (n: number) => {
  for (let i = 0; i < 100 && inbox.length < n; i++) await new Promise((r) => setTimeout(r, 100));
  expect(inbox.length).toBeGreaterThanOrEqual(n);
  return inbox[n - 1]!;
};
const waitFor = async <T>(fn: () => Promise<T | undefined>) => {
  for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('timeout');
};
const base = (over: object = {}) => ({ reportId, name: 'Resumo mensal', cron: '0 8 1 * *', params: { ini: '@inicio_mes_anterior' }, format: 'pdf', recipients: ['gestor@empresa.com'], ...over });
const post = (body: unknown, token = designer) => t.call('POST', '/schedules', { token, body });

beforeAll(async () => {
  await seedCustomerData();
  mail = new SMTPServer({
    authOptional: true, disabledCommands: ['STARTTLS'],
    onData(stream, _s, cb) { simpleParser(stream).then((m) => { inbox.push(m); cb(); }, cb); },
  });
  await new Promise<void>((res) => mail.listen(0, '127.0.0.1', res));
  smtpPort = (mail.server.address() as { port: number }).port;

  t = await startApp({ smtp: smtp() });
  admin = await t.login('admin@example.com', ADMIN_PASSWORD);
  const mk = (email: string, role: string) => t.call('POST', '/users', { token: admin, body: { email, name: email.split('@')[0], password: 'senha-forte-1', role } });
  await mk('dani@example.com', 'designer'); await mk('vera@example.com', 'viewer');
  designer = await t.login('dani@example.com', 'senha-forte-1'); viewer = await t.login('vera@example.com', 'senha-forte-1');
  const connId = (await t.call('POST', '/connections', { token: designer, body: { name: 'Vendas', ...DB } })).json.id;
  const mkReport = async (name: string, publish: boolean) => {
    const id = (await t.call('POST', '/reports', { token: designer, body: { name, source: { connectionId: connId, sql: SQL }, template: { ...TEMPLATE, name } } })).json.id;
    if (publish) await t.call('POST', `/reports/${id}/publish`, { token: designer, body: { version: 1 } });
    return id as string;
  };
  reportId = await mkReport('Vendas agendadas', true);
  unpublishedId = await mkReport('Rascunho', false);
}, 60_000);
afterAll(async () => { await t?.cleanup(); await new Promise<void>((r) => mail ? mail.close(() => r()) : r()); });

describe('agendamento: validações', () => {
  it('só TI cria; a tela de configuração informa o SMTP', async () => {
    expect((await post(base(), viewer)).status).toBe(403);
    const cfg = (await t.call('GET', '/schedules/config', { token: designer })).json;
    expect(cfg).toMatchObject({ smtpConfigured: true, timezone: 'America/Sao_Paulo', minIntervalMinutes: 5 });
    expect(cfg.relativeDates.map((d: any) => d.value)).toContain('@inicio_mes_anterior');
  });
  it('recusa recorrência inválida, frequente demais, fuso ruim, relatório não publicado', async () => {
    expect((await post(base({ cron: 'todo dia util' }))).json.error.code).toBe('INVALID_CRON');
    expect((await post(base({ cron: '* * * * *' }))).json.error.code).toBe('TOO_FREQUENT');
    expect((await post(base({ timezone: 'Marte/Olimpo' }))).status).toBe(400);
    expect((await post(base({ reportId: unpublishedId }))).json.error.code).toBe('NOT_PUBLISHED');
  });
  it('valida destinatários e parâmetros (obrigatório e data relativa inexistente)', async () => {
    expect((await post(base({ recipients: [] }))).status).toBe(400);
    expect((await post(base({ recipients: ['isso-nao-e-email'] }))).status).toBe(400);
    expect((await post(base({ params: {} }))).json.error.code).toBe('INVALID_PARAMETERS');
    expect((await post(base({ params: { ini: '@semana_que_vem' } }))).json.error.code).toBe('INVALID_PARAMETERS');
  });
  it('prévia dos próximos horários', async () => {
    const r = await t.call('POST', '/schedules/preview', { token: designer, body: { cron: '0 8 * * 1', timezone: 'America/Sao_Paulo' } });
    expect(r.json.times).toHaveLength(5);
    expect(new Date(r.json.times[0]).getUTCHours()).toBe(11); // 08:00 em São Paulo = 11:00 UTC
    expect((await t.call('POST', '/schedules/preview', { token: designer, body: { cron: 'nao e um cron' } })).status).toBe(422);
  });
});

describe('agendamento: execução e e-mail', () => {
  it('cria; "enviar agora" gera o PDF e entrega por e-mail com a data relativa resolvida', async () => {
    const c = await post(base({ recipients: ['Gestor@Empresa.com', 'gestor@empresa.com', 'dir@empresa.com'], message: 'Segue o resumo.' }));
    expect(c.status).toBe(201);
    expect(c.json.recipients).toEqual(['gestor@empresa.com', 'dir@empresa.com']); // normaliza e remove duplicado
    expect(c.json.nextRunAt).toBeTruthy();
    scheduleId = c.json.id;

    const run = await t.call('POST', `/schedules/${scheduleId}/run`, { token: designer });
    expect(run.status).toBe(202);
    const m = await waitMail(1);
    expect(m.to).toBeTruthy();
    expect((m.to as any).value.map((a: any) => a.address)).toEqual(['gestor@empresa.com', 'dir@empresa.com']);
    expect(m.subject).toMatch(/^Vendas agendadas — \d{2}\/\d{2}\/\d{4}$/);
    expect(m.text).toContain('Segue o resumo.');
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments[0]!.filename).toMatch(/\.pdf$/);
    expect(m.attachments[0]!.content.subarray(0, 4).toString()).toBe('%PDF');

    const ex = await waitFor(async () => {
      const list = (await t.call('GET', `/executions?reportId=${reportId}`, { token: designer })).json;
      const e = (list.items ?? list).find((x: any) => x.scheduled && x.delivery);
      return e;
    });
    expect(ex.delivery).toBe('sent');
    expect(ex.params.ini).toBe(resolveRelativeDate('@inicio_mes_anterior', 'America/Sao_Paulo'));
    const s = (await t.call('GET', '/schedules', { token: designer })).json.find((x: any) => x.id === scheduleId);
    expect(s).toMatchObject({ lastStatus: 'sent', lastError: null, reportName: 'Vendas agendadas' });
  });

  it('o agendador dispara o que venceu, avança a próxima data e ignora o desligado', async () => {
    const deps = { config: t.config, db: t.db, boss: t.boss };
    const before = inbox.length;
    await t.db.query(`UPDATE schedules SET next_run_at = now() - interval '1 minute' WHERE id = $1`, [scheduleId]);
    expect(await tickSchedules(deps)).toBe(1);
    await waitMail(before + 1);
    const s = await t.db.one('SELECT next_run_at FROM schedules WHERE id = $1', [scheduleId]);
    expect(new Date(s.next_run_at).getTime()).toBeGreaterThan(Date.now());
    expect(await tickSchedules(deps)).toBe(0); // nada vencido

    await t.call('PUT', `/schedules/${scheduleId}`, { token: designer, body: base({ enabled: false }) });
    expect((await t.db.one('SELECT next_run_at FROM schedules WHERE id = $1', [scheduleId])).next_run_at).toBeNull();
    await t.db.query(`UPDATE schedules SET next_run_at = now() - interval '1 minute' WHERE id = $1`, [scheduleId]);
    expect(await tickSchedules(deps)).toBe(0);
  });

  it('disparo perdido há mais de 6 h é pulado e registrado', async () => {
    await t.db.query(`UPDATE schedules SET enabled = true, next_run_at = now() - interval '7 hours' WHERE id = $1`, [scheduleId]);
    const before = inbox.length;
    expect(await tickSchedules({ config: t.config, db: t.db, boss: t.boss })).toBe(0);
    expect((await t.db.one('SELECT last_status FROM schedules WHERE id = $1', [scheduleId])).last_status).toBe('skipped');
    expect(inbox.length).toBe(before);
  });

  it('falha de envio fica registrada (SMTP fora do ar) e o relatório despublicado avisa o erro', async () => {
    const down = await startApp({ smtp: smtp({ port: 1 }) }); // nada escutando na porta 1
    try {
      const a = await down.login('admin@example.com', ADMIN_PASSWORD);
      const connId = (await down.call('POST', '/connections', { token: a, body: { name: 'V', ...DB } })).json.id;
      const rid = (await down.call('POST', '/reports', { token: a, body: { name: 'X', source: { connectionId: connId, sql: SQL }, template: TEMPLATE } })).json.id;
      await down.call('POST', `/reports/${rid}/publish`, { token: a, body: { version: 1 } });
      const sid = (await down.call('POST', '/schedules', { token: a, body: { ...base(), reportId: rid } })).json.id;
      await down.call('POST', `/schedules/${sid}/run`, { token: a });
      const s = await waitFor(async () => {
        const x = (await down.call('GET', '/schedules', { token: a })).json.find((q: any) => q.id === sid);
        return x.lastStatus === 'error' ? x : undefined;
      });
      expect(s.lastError).toMatch(/Falha ao enviar o e-mail/);
      await down.call('POST', `/reports/${rid}/unpublish`, { token: a });
      const r = await down.call('POST', `/schedules/${sid}/run`, { token: a });
      expect(r.json.error.code).toBe('NOT_PUBLISHED');
    } finally { await down.cleanup(); }
  });

  it('anexo acima do limite não é enviado', async () => {
    const small = await startApp({ smtp: smtp(), mailMaxBytes: 100 });
    try {
      const a = await small.login('admin@example.com', ADMIN_PASSWORD);
      const connId = (await small.call('POST', '/connections', { token: a, body: { name: 'V', ...DB } })).json.id;
      const rid = (await small.call('POST', '/reports', { token: a, body: { name: 'Y', source: { connectionId: connId, sql: SQL }, template: TEMPLATE } })).json.id;
      await small.call('POST', `/reports/${rid}/publish`, { token: a, body: { version: 1 } });
      const sid = (await small.call('POST', '/schedules', { token: a, body: { ...base(), reportId: rid } })).json.id;
      const before = inbox.length;
      await small.call('POST', `/schedules/${sid}/run`, { token: a });
      const s = await waitFor(async () => {
        const x = (await small.call('GET', '/schedules', { token: a })).json.find((q: any) => q.id === sid);
        return x.lastStatus === 'error' ? x : undefined;
      });
      expect(s.lastError).toMatch(/excede o limite/);
      expect(inbox.length).toBe(before);
    } finally { await small.cleanup(); }
  });
});

describe('agendamento: SMTP não configurado e domínios permitidos', () => {
  it('sem SMTP: cria, mas "enviar agora" explica o motivo', async () => {
    const none = await startApp({ smtp: undefined });
    try {
      const a = await none.login('admin@example.com', ADMIN_PASSWORD);
      expect((await none.call('GET', '/schedules/config', { token: a })).json.smtpConfigured).toBe(false);
      expect((await none.call('POST', '/schedules/test-email', { token: a, body: { to: 'a@b.com' } })).json.error.code).toBe('SMTP_NOT_CONFIGURED');
    } finally { await none.cleanup(); }
  });
  it('domínios permitidos valem ao criar e no e-mail de teste', async () => {
    const lim = await startApp({ smtp: smtp({ allowedDomains: ['empresa.com'] }) });
    try {
      const a = await lim.login('admin@example.com', ADMIN_PASSWORD);
      const connId = (await lim.call('POST', '/connections', { token: a, body: { name: 'V', ...DB } })).json.id;
      const rid = (await lim.call('POST', '/reports', { token: a, body: { name: 'Z', source: { connectionId: connId, sql: SQL }, template: TEMPLATE } })).json.id;
      await lim.call('POST', `/reports/${rid}/publish`, { token: a, body: { version: 1 } });
      const bad = await lim.call('POST', '/schedules', { token: a, body: { ...base(), reportId: rid, recipients: ['ok@empresa.com', 'fora@gmail.com'] } });
      expect(bad.json.error.code).toBe('RECIPIENT_NOT_ALLOWED');
      expect(bad.json.error.details.blocked).toEqual(['fora@gmail.com']);
      expect((await lim.call('POST', '/schedules', { token: a, body: { ...base(), reportId: rid, recipients: ['ok@empresa.com'] } })).status).toBe(201);
      expect((await lim.call('POST', '/schedules/test-email', { token: a, body: { to: 'x@gmail.com' } })).json.error.code).toBe('RECIPIENT_NOT_ALLOWED');
      const before = inbox.length;
      expect((await lim.call('POST', '/schedules/test-email', { token: a, body: { to: 'ti@empresa.com' } })).status).toBe(200);
      expect((await waitMail(before + 1)).subject).toBe('Teste do Gabarize Reports');
    } finally { await lim.cleanup(); }
  });
  it('apagar o relatório apaga seus agendamentos; apagar o agendamento mantém o histórico', async () => {
    expect((await t.call('DELETE', `/schedules/${scheduleId}`, { token: designer })).status).toBe(204);
    expect((await t.call('GET', `/executions?reportId=${reportId}`, { token: designer })).json).toBeTruthy();
    const c = (await post(base())).json.id;
    await t.call('DELETE', `/reports/${reportId}`, { token: designer });
    expect((await t.call('GET', '/schedules', { token: designer })).json.find((x: any) => x.id === c)).toBeUndefined();
  });
});
