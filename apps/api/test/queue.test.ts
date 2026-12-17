import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { maintenance, QUEUE } from '../src/execution/queue';
import { runExecution } from '../src/execution/runner';
import { ADMIN_PASSWORD, DATABASE_URL, seedCustomerData, startApp } from './helpers';

type Ctx = Awaited<ReturnType<typeof startApp>>;
let t: Ctx;
let admin: string, viewer: string, viewer2: string;
const CUSTOMER_DB = { dialect: 'postgres', host: '127.0.0.1', port: 55433, database: 'gz', username: 'gz', password: 'gz_pass' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const template = (name: string) => ({
  schemaVersion: 1,
  name,
  parameters: [{ name: 'ini', type: 'date', required: true }],
  bands: {
    columnHeader: { height: 16, elements: [{ type: 'text', x: 0, y: 0, width: 200, height: 16, text: 'Produto' }] },
    detail: { height: 14, elements: [{ type: 'text', x: 0, y: 0, width: 200, height: 14, text: '{{ F.produto }}' }] },
  },
});

/** Cria conexão + dataset + relatório publicado e liberado para `viewer`. */
async function setupReport(name: string, sql: string, maxConcurrent: number, connName = name) {
  const conn = (await t.call('POST', '/connections', { token: admin, body: { name: connName, ...CUSTOMER_DB, maxConcurrent, poolMax: 10 } })).json;
  const ds = (await t.call('POST', '/datasets', { token: admin, body: { name, connectionId: conn.id, sql } })).json;
  const rep = (await t.call('POST', '/reports', { token: admin, body: { name, datasetId: ds.id, template: template(name) } })).json;
  await t.call('POST', `/reports/${rep.id}/publish`, { token: admin, body: { version: 1 } });
  await t.call('PUT', `/reports/${rep.id}/grants`, { token: admin, body: { userIds: [viewerId] } });
  return { conn, ds, rep };
}
let viewerId: string;

const exec = (token: string, reportId: string, body: object = {}) =>
  t.call('POST', `/reports/${reportId}/execute`, { token, body: { params: { ini: '2026-01-01' }, ...body } });
const status = async (token: string, id: string) => (await t.call('GET', `/executions/${id}`, { token })).json;
async function until(token: string, id: string, pred: (s: any) => boolean, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const s = await status(token, id);
    if (pred(s)) return s;
    if (Date.now() > end) throw new Error(`timeout esperando execução ${id}; último estado: ${JSON.stringify(s)}`);
    await sleep(50);
  }
}
const done = (s: any) => ['success', 'error', 'canceled'].includes(s.status);

const FAST_SQL = 'SELECT id, produto FROM public.gz_sales WHERE id <= 20 AND dt >= $P{ini} ORDER BY id';
/** ~0,2 s por execução: dorme 10 ms em cada uma das 20 linhas. */
const SLOW_SQL = 'SELECT id, produto FROM public.gz_sales WHERE id <= 20 AND dt >= $P{ini} AND pg_sleep(0.01)::text IS NOT NULL ORDER BY id';

beforeAll(async () => {
  await seedCustomerData();
  t = await startApp({ maxActivePerUser: 1000, workerConcurrency: 8 });
  admin = await t.login('admin@example.com', ADMIN_PASSWORD);
  const mk = async (email: string) =>
    (await t.call('POST', '/users', { token: admin, body: { email, name: email.split('@')[0], password: 'senha-forte-1', role: 'viewer' } })).json;
  viewerId = (await mk('vera@example.com')).id;
  await mk('vitor@example.com');
  viewer = await t.login('vera@example.com', 'senha-forte-1');
  viewer2 = await t.login('vitor@example.com', 'senha-forte-1');
}, 60_000);
afterAll(async () => { await t?.cleanup(); });

describe('fluxo assíncrono', () => {
  let report: { rep: any; conn: any };

  it('enfileira (202), processa e permite baixar depois; só o dono e a TI veem', async () => {
    report = await setupReport('rel-rapido', FAST_SQL, 5);
    const r = await exec(viewer, report.rep.id, { format: 'pdf' });
    expect(r.status).toBe(202);
    expect(r.json.status).toBe('queued');
    const s = await until(viewer, r.json.id, done);
    expect(s).toMatchObject({ status: 'success', rowCount: 20, fileAvailable: true, format: 'pdf' });

    const file = await t.call('GET', `/executions/${r.json.id}/file`, { token: viewer });
    expect(file.status).toBe(200);
    expect(file.raw.subarray(0, 5).toString()).toBe('%PDF-');
    expect(String(file.headers['content-disposition'])).toContain('rel_rapido.pdf');

    expect((await t.call('GET', `/executions/${r.json.id}`, { token: viewer2 })).status).toBe(404);
    expect((await t.call('GET', `/executions/${r.json.id}/file`, { token: viewer2 })).status).toBe(404);
    expect((await t.call('GET', `/executions/${r.json.id}/file`, { token: admin })).status).toBe(200);
  });

  it('wait: devolve o arquivo direto se terminar a tempo', async () => {
    const r = await exec(viewer, report.rep.id, { format: 'xlsx', wait: 20 });
    expect(r.status).toBe(200);
    expect(r.raw.subarray(0, 2).toString()).toBe('PK');
    expect(r.headers['x-execution-id']).toBeTruthy();
  });

  it('wait com falha devolve o erro HTTP correspondente e registra o código', async () => {
    const original = t.config.maxRows;
    t.config.maxRows = 3;
    const r = await exec(viewer, report.rep.id, { wait: 20 });
    t.config.maxRows = original;
    expect(r.status).toBe(422);
    expect(r.json.error.code).toBe('ROW_LIMIT');
    const last = (await t.call('GET', '/executions?status=error', { token: viewer })).json[0];
    expect(last).toMatchObject({ status: 'error', errorCode: 'ROW_LIMIT', fileAvailable: false });
    expect((await t.call('GET', `/executions/${last.id}/file`, { token: viewer })).status).toBe(409);
  });

  it('arquivo acima do limite falha com FILE_TOO_LARGE', async () => {
    const original = t.config.maxFileBytes;
    t.config.maxFileBytes = 200;
    const r = await exec(viewer, report.rep.id, { wait: 20 });
    t.config.maxFileBytes = original;
    expect(r.json.error.code).toBe('FILE_TOO_LARGE');
  });

  it('parâmetro inválido: 400 imediato, sem criar execução', async () => {
    const before = (await t.call('GET', '/executions', { token: viewer })).json.length;
    const r = await t.call('POST', `/reports/${report.rep.id}/execute`, { token: viewer, body: { params: {} } });
    expect(r.status).toBe(400);
    expect((await t.call('GET', '/executions', { token: viewer })).json.length).toBe(before);
  });
});

describe('cancelamento e limites por usuário', () => {
  it('cancela na fila (sem rodar) e limita execuções ativas por usuário (429)', async () => {
    const { rep } = await setupReport('rel-fila', FAST_SQL, 5);
    await t.boss.pauseQueue(QUEUE);
    const originalLimit = t.config.maxActivePerUser;
    try {
      t.config.maxActivePerUser = 2;
      const a = await exec(viewer2, rep.id); // viewer2 não tem grant? libera:
      expect(a.status).toBe(404);
      await t.call('PUT', `/reports/${rep.id}/grants`, { token: admin, body: { userIds: [viewerId, (await t.call('GET', '/auth/me', { token: viewer2 })).json.id] } });
      const e1 = await exec(viewer2, rep.id);
      const e2 = await exec(viewer2, rep.id);
      expect([e1.status, e2.status]).toEqual([202, 202]);
      const e3 = await exec(viewer2, rep.id);
      expect(e3.status).toBe(429);
      expect(e3.json.error.code).toBe('TOO_MANY_EXECUTIONS');
      // outro usuário não é afetado
      expect((await exec(viewer, rep.id)).status).toBe(202);

      expect((await t.call('GET', `/executions/${e1.json.id}/file`, { token: viewer2 })).status).toBe(409); // NOT_READY
      const c = await t.call('POST', `/executions/${e1.json.id}/cancel`, { token: viewer2 });
      expect(c.json.status).toBe('canceled');
      expect((await t.call('POST', `/executions/${e1.json.id}/cancel`, { token: viewer2 })).status).toBe(409);
      expect((await t.call('POST', `/executions/${e1.json.id}/cancel`, { token: viewer })).status).toBe(404); // não é dele
    } finally {
      t.config.maxActivePerUser = originalLimit;
      await t.boss.resumeQueue(QUEUE);
    }
    // o job da execução cancelada é entregue e ignorado; a outra roda normalmente
    await sleep(2000);
    const list = (await t.call('GET', `/executions?reportId=${rep.id}&limit=50`, { token: admin })).json;
    expect(list.filter((e: any) => e.status === 'canceled')).toHaveLength(1);
    expect(list.filter((e: any) => e.status === 'success').length).toBe(2);
    expect(list.find((e: any) => e.status === 'canceled').fileAvailable).toBe(false);
  }, 60_000);

  it('cancela uma execução em andamento', async () => {
    const { rep } = await setupReport('rel-lento', 'SELECT id, produto FROM public.gz_sales WHERE id <= 100 AND dt >= $P{ini} AND pg_sleep(0.1)::text IS NOT NULL ORDER BY id', 5);
    const r = await exec(viewer, rep.id);
    await until(viewer, r.json.id, (s) => s.status === 'running');
    const t0 = Date.now();
    await t.call('POST', `/executions/${r.json.id}/cancel`, { token: viewer });
    const s = await until(viewer, r.json.id, done, 15_000);
    expect(s.status).toBe('canceled');
    expect(Date.now() - t0).toBeLessThan(3_000); // a consulta completa levaria ~10 s
    expect(s.fileAvailable).toBe(false);
  }, 40_000);
});

describe('robustez', () => {
  it('entrega duplicada do mesmo job executa uma vez só', async () => {
    const { rep } = await setupReport('rel-dup', FAST_SQL, 5);
    await t.boss.pauseQueue(QUEUE);
    const r = await exec(viewer, rep.id);
    const deps = { config: t.config, db: t.db, manager: t.manager };
    await Promise.all([runExecution(deps, r.json.id), runExecution(deps, r.json.id)]);
    await t.boss.resumeQueue(QUEUE);
    const s = await until(viewer, r.json.id, done);
    expect(s.status).toBe('success');
    expect((await t.db.one('SELECT count(*)::int AS n FROM execution_files WHERE execution_id = $1', [r.json.id])).n).toBe(1);
  });

  it('manutenção: marca como erro execuções sem heartbeat e apaga arquivos vencidos', async () => {
    const stale = await t.db.one(
      `INSERT INTO executions (report_name, version, user_id, format, status, started_at, heartbeat_at)
       VALUES ('fantasma', 1, $1, 'pdf', 'running', now() - interval '10 minutes', now() - interval '10 minutes') RETURNING id`, [viewerId]);
    const fresh = await t.db.one(
      `INSERT INTO executions (report_name, version, user_id, format, status, started_at, heartbeat_at)
       VALUES ('vivo', 1, $1, 'pdf', 'running', now(), now()) RETURNING id`, [viewerId]);
    const old = await t.db.one(
      `INSERT INTO executions (report_name, version, user_id, format, status) VALUES ('velho', 1, $1, 'pdf', 'success') RETURNING id`, [viewerId]);
    await t.db.query(`INSERT INTO execution_files (execution_id, mime, filename, size, content, created_at) VALUES ($1,'application/pdf','x.pdf',1,'\\x00', now() - interval '30 days')`, [old.id]);

    const r = await maintenance(t.db, t.config);
    expect(r.reaped).toBe(1);
    expect(r.filesDeleted).toBeGreaterThanOrEqual(1);
    expect(await status(admin, stale.id)).toMatchObject({ status: 'error', errorCode: 'INTERRUPTED' });
    expect((await status(admin, fresh.id)).status).toBe('running');
    const gone = await t.call('GET', `/executions/${old.id}/file`, { token: admin });
    expect(gone.status).toBe(410);
  });
});

describe('carga: proteção do banco do cliente', () => {
  it('uma conexão lenta não trava as demais (sem bloqueio na fila)', async () => {
    const slow = await setupReport('rel-A-lento', 'SELECT id, produto FROM public.gz_sales WHERE id <= 20 AND dt >= $P{ini} AND pg_sleep(0.1)::text IS NOT NULL ORDER BY id', 1);
    const fast = await setupReport('rel-B-rapido', FAST_SQL, 5);
    // 6 execuções de ~2 s na conexão A (limite 1 → ~12 s no total), depois 1 rápida na conexão B
    const slowRuns = await Promise.all(Array.from({ length: 6 }, () => exec(viewer, slow.rep.id)));
    const t0 = Date.now();
    const b = await exec(viewer, fast.rep.id);
    await until(viewer, b.json.id, done, 10_000);
    const bMs = Date.now() - t0;
    // espera TODAS (a ordem na fila não é estritamente FIFO) para não contaminar os testes seguintes
    const results = await Promise.all(slowRuns.map((r) => until(viewer, r.json.id, done, 60_000)));
    expect(results.every((s) => s.status === 'success')).toBe(true);
    expect(bMs).toBeLessThan(5_000); // com bloqueio, esperaria o backlog inteiro da conexão A
  }, 90_000);

  it('CRITÉRIO DE ACEITE: 200 execuções simultâneas, conexão limitada a 5, sem estourar o banco do cliente', async () => {
    const { rep, conn } = await setupReport('rel-carga', SLOW_SQL, 5);
    expect(conn.maxConcurrent).toBe(5);

    // monitor no banco do CLIENTE, medindo só as sessões do Gabarize
    const monitor = new pg.Client({ connectionString: DATABASE_URL, application_name: 'monitor' });
    await monitor.connect();
    let peakActive = 0, peakSessions = 0, peakRunning = 0, samples = 0;
    let running = true;
    const sampler = (async () => {
      while (running) {
        const r = await monitor.query(
          `SELECT count(*) FILTER (WHERE state = 'active' AND query LIKE '%pg_sleep(0.01)%')::int AS active, count(*) FILTER (WHERE query LIKE '%pg_sleep(0.01)%')::int AS sessions
           FROM pg_stat_activity WHERE application_name = 'gabarize-reports' AND datname = 'gz'`);
        peakActive = Math.max(peakActive, r.rows[0].active);
        peakSessions = Math.max(peakSessions, r.rows[0].sessions);
        const run = await t.db.one(`SELECT count(*)::int AS n FROM executions WHERE status = 'running' AND report_id = $1`, [rep.id]);
        peakRunning = Math.max(peakRunning, run!.n);
        samples++;
        await sleep(15);
      }
    })();

    const t0 = Date.now();
    const posted = await Promise.all(Array.from({ length: 200 }, (_, i) => exec(i % 2 ? viewer : admin, rep.id, { format: i % 3 ? 'pdf' : 'xlsx' })));
    expect(posted.every((p) => p.status === 202)).toBe(true);
    const ids = posted.map((p) => p.json.id as string);

    // espera todas terminarem
    for (;;) {
      const list = (await t.call('GET', `/executions?reportId=${rep.id}&limit=200`, { token: admin })).json as any[];
      if (list.length === 200 && list.every(done)) break;
      if (Date.now() - t0 > 150_000) throw new Error('timeout da carga');
      await sleep(250);
    }
    running = false;
    await sampler;
    await monitor.end();
    const elapsed = Date.now() - t0;

    const all = (await t.call('GET', `/executions?reportId=${rep.id}&limit=200`, { token: admin })).json as any[];
    const failed = all.filter((e) => e.status !== 'success');
    expect(failed.map((e) => `${e.errorCode}:${e.error}`)).toEqual([]);
    expect(new Set(ids).size).toBe(200);
    expect(all.every((e) => e.rowCount === 20 && e.fileAvailable)).toBe(true);

    console.log(`[carga] 200 execuções em ${(elapsed / 1000).toFixed(1)} s | pico de consultas ativas no banco do cliente: ${peakActive} (limite 5) | pico de execuções 'running': ${peakRunning} | sessões do pool testado (que rodaram a consulta de carga): ${peakSessions} | amostras: ${samples}`);
    expect(peakActive).toBeLessThanOrEqual(5);
    expect(peakActive).toBeGreaterThanOrEqual(4); // o limite foi realmente atingido (o teste discrimina)
    expect(peakSessions).toBeLessThanOrEqual(10);
    // sanidade de throughput: 200 × ~0,2 s ÷ 5 em paralelo ≈ 8 s; com folga para PDF/XLSX
    expect(elapsed).toBeLessThan(120_000);
  }, 180_000);
});
