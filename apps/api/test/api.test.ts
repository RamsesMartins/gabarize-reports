import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedCustomerData, startApp, ADMIN_PASSWORD } from './helpers';
import { isIntegerDbType, starterTemplate } from '../src/starter';

type Ctx = Awaited<ReturnType<typeof startApp>>;
let t: Ctx;
let admin: string, designer: string, viewer: string, viewer2: string;
let ids: { viewer: string; viewer2: string; conn: string; ds: string; report: string };

const CUSTOMER_DB = { dialect: 'postgres', host: '127.0.0.1', port: 55433, database: 'gz', username: 'gz', password: 'gz_pass' };
const SALES_SQL = 'SELECT id, regiao, produto, valor, dt FROM public.gz_sales WHERE regiao = $P{regiao} AND dt >= $P{ini} ORDER BY id';

const salesTemplate = (name: string) => ({
  schemaVersion: 1,
  name,
  parameters: [
    { name: 'regiao', type: 'string', label: 'Região', required: true },
    { name: 'ini', type: 'date', label: 'A partir de', required: true },
  ],
  bands: {
    title: { height: 30, elements: [{ type: 'text', x: 0, y: 0, width: 500, height: 24, text: 'Vendas {{ P.regiao }} desde {{ fmtDate(P.ini) }}', style: { bold: true, fontSize: 14 } }] },
    columnHeader: { height: 16, elements: [{ type: 'text', x: 0, y: 0, width: 200, height: 16, text: 'Produto' }, { type: 'text', x: 200, y: 0, width: 100, height: 16, text: 'Valor' }] },
    detail: { height: 14, elements: [
      { type: 'text', x: 0, y: 0, width: 200, height: 14, text: '{{ F.produto }}' },
      { type: 'text', x: 200, y: 0, width: 100, height: 14, text: '{{ F.valor }}', format: 'number' },
    ] },
    pageFooter: { height: 16, elements: [{ type: 'text', x: 0, y: 2, width: 500, height: 12, text: 'Página {{ PAGE_NUMBER }} de {{ PAGE_COUNT }}' }] },
  },
});

beforeAll(async () => {
  await seedCustomerData();
  t = await startApp();
  admin = await t.login('admin@example.com', ADMIN_PASSWORD);
  const mk = async (email: string, role: string) =>
    (await t.call('POST', '/users', { token: admin, body: { email, name: email.split('@')[0], password: 'senha-forte-1', role } })).json;
  await mk('dani@example.com', 'designer');
  const v1 = await mk('vera@example.com', 'viewer');
  const v2 = await mk('vitor@example.com', 'viewer');
  designer = await t.login('dani@example.com', 'senha-forte-1');
  viewer = await t.login('vera@example.com', 'senha-forte-1');
  viewer2 = await t.login('vitor@example.com', 'senha-forte-1');
  ids = { viewer: v1.id, viewer2: v2.id } as never;
}, 60_000);
afterAll(async () => { await t?.cleanup(); });

describe('autenticação e papéis', () => {
  it('login inválido: mesma resposta para e-mail inexistente e senha errada', async () => {
    const a = await t.call('POST', '/auth/login', { body: { email: 'admin@example.com', password: 'errada' } });
    const b = await t.call('POST', '/auth/login', { body: { email: 'ninguem@example.com', password: 'errada' } });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.json.error.message).toBe(b.json.error.message);
  });

  it('exige token; /auth/me devolve o usuário', async () => {
    expect((await t.call('GET', '/auth/me')).status).toBe(401);
    expect((await t.call('GET', '/auth/me', { token: 'lixo' })).status).toBe(401);
    expect((await t.call('GET', '/auth/me', { token: designer })).json).toMatchObject({ email: 'dani@example.com', role: 'designer' });
  });

  it('matriz de permissões', async () => {
    expect((await t.call('GET', '/connections', { token: viewer })).status).toBe(403);
    expect((await t.call('POST', '/datasets', { token: viewer, body: {} })).status).toBe(403);
    expect((await t.call('GET', '/reports', { token: viewer })).status).toBe(403);
    expect((await t.call('POST', '/users', { token: designer, body: {} })).status).toBe(403);
    expect((await t.call('GET', '/users', { token: designer })).status).toBe(200);
    expect((await t.call('GET', '/connections', { token: designer })).status).toBe(200);
  });

  it('não permite desativar a si mesmo; senha fraca é rejeitada', async () => {
    const me = (await t.call('GET', '/auth/me', { token: admin })).json;
    expect((await t.call('PATCH', `/users/${me.id}`, { token: admin, body: { active: false } })).status).toBe(409);
    const weak = await t.call('POST', '/users', { token: admin, body: { email: 'x@example.com', name: 'x', password: '123', role: 'viewer' } });
    expect(weak.status).toBe(400);
  });

  it('e-mail duplicado (sem diferenciar maiúsculas) dá 409', async () => {
    const r = await t.call('POST', '/users', { token: admin, body: { email: 'DANI@example.com', name: 'd', password: 'senha-forte-1', role: 'viewer' } });
    expect(r.status).toBe(409);
  });
});

describe('conexões', () => {
  it('cria sem expor a senha e guarda criptografada', async () => {
    const r = await t.call('POST', '/connections', { token: designer, body: { name: 'Banco de vendas', ...CUSTOMER_DB, maxConcurrent: 3 } });
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.json)).not.toContain('gz_pass');
    expect(r.json).toMatchObject({ hasPassword: true, maxConcurrent: 3 });
    ids.conn = r.json.id;

    const raw = await t.db.one('SELECT password_enc FROM connections WHERE id = $1', [ids.conn]);
    expect(raw.password_enc).not.toContain('gz_pass');
    expect(raw.password_enc.startsWith('v1.')).toBe(true);
    expect(JSON.stringify((await t.call('GET', '/connections', { token: designer })).json)).not.toContain('gz_pass');
  });

  it('testa a conexão e lista o schema do cliente', async () => {
    const test = await t.call('POST', `/connections/${ids.conn}/test`, { token: designer });
    expect(test.json).toMatchObject({ ok: true });
    const schema = (await t.call('GET', `/connections/${ids.conn}/schema`, { token: designer })).json;
    const sales = schema.find((x: any) => x.name === 'gz_sales');
    expect(sales.columns.map((c: any) => c.name)).toEqual(['id', 'regiao', 'produto', 'valor', 'dt']);
  });

  it('nome duplicado dá 409', async () => {
    expect((await t.call('POST', '/connections', { token: designer, body: { name: 'Banco de vendas', ...CUSTOMER_DB } })).status).toBe(409);
  });

  it('PUT sem senha mantém a atual; com senha errada o teste falha sem vazá-la', async () => {
    const { password: _p, ...noPass } = CUSTOMER_DB;
    const keep = await t.call('PUT', `/connections/${ids.conn}`, { token: designer, body: { name: 'Banco de vendas', ...noPass, maxConcurrent: 4 } });
    expect(keep.status).toBe(200);
    expect((await t.call('POST', `/connections/${ids.conn}/test`, { token: designer })).json.ok).toBe(true);

    await t.call('PUT', `/connections/${ids.conn}`, { token: designer, body: { name: 'Banco de vendas', ...CUSTOMER_DB, password: 'senha-errada-zzz' } });
    const bad = await t.call('POST', `/connections/${ids.conn}/test`, { token: designer });
    expect(bad.json.ok).toBe(false);
    expect(JSON.stringify(bad.json)).not.toContain('senha-errada-zzz');

    await t.call('PUT', `/connections/${ids.conn}`, { token: designer, body: { name: 'Banco de vendas', ...CUSTOMER_DB } }); // restaura
    expect((await t.call('POST', `/connections/${ids.conn}/test`, { token: designer })).json.ok).toBe(true);
  });
});

describe('datasets', () => {
  it('rejeita SQL que não é somente leitura', async () => {
    for (const sql of ['DELETE FROM public.gz_sales', 'SELECT 1; DROP TABLE x', 'UPDATE public.gz_sales SET valor = 0']) {
      const r = await t.call('POST', '/datasets', { token: designer, body: { name: 'ruim', connectionId: ids.conn, sql } });
      expect(r.status, sql).toBe(422);
      expect(r.json.error.code).toBe('FORBIDDEN_SQL');
    }
  });

  it('cria, descobre campos e parâmetros', async () => {
    const r = await t.call('POST', '/datasets', { token: designer, body: { name: 'Vendas', connectionId: ids.conn, sql: SALES_SQL } });
    expect(r.status).toBe(201);
    expect(r.json.fields.map((f: any) => [f.name, f.type])).toEqual([
      ['id', 'number'], ['regiao', 'string'], ['produto', 'string'], ['valor', 'number'], ['dt', 'date'],
    ]);
    expect(r.json.parameters).toEqual(['regiao', 'ini']);
    ids.ds = r.json.id;
  });

  it('preview traz só as primeiras linhas e respeita os parâmetros', async () => {
    const r = await t.call('POST', `/datasets/${ids.ds}/preview`, {
      token: designer,
      body: { params: { regiao: 'Sul', ini: '2026-01-01' }, paramTypes: { ini: 'date' }, limit: 5 },
    });
    expect(r.status).toBe(200);
    expect(r.json.rows).toHaveLength(5);
    expect(r.json.rows.every((x: any) => x.regiao === 'Sul')).toBe(true);
    expect(r.json.truncated).toBe(true);
  });

  it('parâmetro ausente no preview dá 400', async () => {
    const r = await t.call('POST', `/datasets/${ids.ds}/preview`, { token: designer, body: { params: { regiao: 'Sul' } } });
    expect(r.status).toBe(400);
  });

  it('não exclui conexão em uso', async () => {
    expect((await t.call('DELETE', `/connections/${ids.conn}`, { token: designer })).status).toBe(409);
  });
});

describe('relatórios: versões e publicação', () => {
  it('cria com template inicial gerado dos campos do dataset', async () => {
    const r = await t.call('POST', '/reports', { token: designer, body: { name: 'Vendas por região', datasetId: ids.ds } });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ latestVersion: 1, publishedVersion: null, visibility: 'restricted' });
    ids.report = r.json.id;
    const v1 = (await t.call('GET', `/reports/${ids.report}/versions/1`, { token: designer })).json;
    expect(v1.template.fields.map((f: any) => f.name)).toEqual(['id', 'regiao', 'produto', 'valor', 'dt']);
    // $P{x} do SQL do dataset já nasce declarado, senão o relatório inicial não poderia ser publicado
    expect(v1.template.parameters.map((p: any) => p.name).sort()).toEqual(['ini', 'regiao']);
    // `ini` parece data e `regiao` não: o relatório inicial já pede o tipo certo ao usuário
    expect(Object.fromEntries(v1.template.parameters.map((p: any) => [p.name, p.type]))).toEqual({ ini: 'date', regiao: 'string' });
  });

  it('starter: inteiros sem casas decimais, valores com duas', () => {
    expect(['int', 'bigint', 'smallint', 'tinyint(1)', 'integer', 'int4', 'int8', 'serial', 'bigserial', 'int unsigned'].map(isIntegerDbType)).toEqual(Array(10).fill(true));
    expect(['decimal', 'numeric', 'float', 'double', 'money', 'point', 'interval', undefined].map(isIntegerDbType)).toEqual(Array(8).fill(false));
    const t = starterTemplate('x', [{ name: 'n', type: 'number', dbType: 'bigint' }, { name: 'v', type: 'number', dbType: 'decimal' }]) as any;
    expect(t.bands.detail.elements.map((e: any) => e.format)).toEqual(['integer', 'number']);
  });

  it('salvar template inválido: 422 apontando o caminho do erro', async () => {
    const bad = salesTemplate('x') as any;
    bad.bands.detail.elements[0].text = '{{ F.produto + }}';
    const r = await t.call('POST', `/reports/${ids.report}/versions`, { token: designer, body: { template: bad } });
    expect(r.status).toBe(422);
    expect(r.json.error.details[0].path).toBe('bands.detail.elements.0.text');
    expect((await t.call('POST', `/reports/${ids.report}/versions`, { token: designer, body: { template: { schemaVersion: 9 } } })).status).toBe(422);
  });

  it('salvar cria versões sequenciais, inclusive em paralelo', async () => {
    const saves = await Promise.all(
      [1, 2, 3].map((i) => t.call('POST', `/reports/${ids.report}/versions`, { token: designer, body: { template: salesTemplate('Vendas por região'), comment: `v${i}` } })),
    );
    expect(saves.every((s) => s.status === 201)).toBe(true);
    expect(saves.map((s) => s.json.version).sort()).toEqual([2, 3, 4]);
    const list = (await t.call('GET', `/reports/${ids.report}/versions`, { token: designer })).json;
    expect(list.map((v: any) => v.version)).toEqual([4, 3, 2, 1]);
  });

  it('não publica versão que não declara os parâmetros usados no SQL do dataset', async () => {
    const noParams = { ...salesTemplate('sem parâmetros'), parameters: [] };
    const saved = await t.call('POST', `/reports/${ids.report}/versions`, { token: designer, body: { template: noParams } });
    const r = await t.call('POST', `/reports/${ids.report}/publish`, { token: designer, body: { version: saved.json.version } });
    expect(r.status).toBe(422);
    expect(r.json.error.details.missing).toEqual(['regiao', 'ini']);
    expect((await t.call('POST', `/reports/${ids.report}/publish`, { token: designer, body: { version: 99 } })).status).toBe(404);
  });

  it('publica uma versão válida', async () => {
    const r = await t.call('POST', `/reports/${ids.report}/publish`, { token: designer, body: { version: 4 } });
    expect(r.status).toBe(200);
    expect(r.json.publishedVersion).toBe(4);
  });
});

describe('execução por usuários comuns', () => {
  const run = (token: string, body: object, id = () => ids.report) => t.call('POST', `/reports/${id()}/execute`, { token, body: { wait: 30, ...body } });
  const params = { regiao: 'Sul', ini: '2026-01-01' };

  it('sem liberação: o relatório não aparece nem executa (404, sem revelar que existe)', async () => {
    expect((await t.call('GET', '/catalog', { token: viewer })).json).toEqual([]);
    expect((await run(viewer, { params })).status).toBe(404);
  });

  it('com liberação: aparece no catálogo com os parâmetros do formulário', async () => {
    const g = await t.call('PUT', `/reports/${ids.report}/grants`, { token: designer, body: { userIds: [ids.viewer] } });
    expect(g.status).toBe(200);
    const cat = (await t.call('GET', '/catalog', { token: viewer })).json;
    expect(cat).toHaveLength(1);
    expect(cat[0]).toMatchObject({ name: 'Vendas por região', version: 4 });
    expect(cat[0].parameters.map((p: any) => [p.name, p.type, p.required])).toEqual([['regiao', 'string', true], ['ini', 'date', true]]);
    expect((await t.call('GET', '/catalog', { token: viewer2 })).json).toEqual([]);
  });

  it('gera PDF', async () => {
    const r = await run(viewer, { params, format: 'pdf' });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.raw.subarray(0, 5).toString()).toBe('%PDF-');
    expect(Number(r.headers['x-row-count'])).toBeGreaterThan(50);
    expect(String(r.headers['content-disposition'])).toContain('Vendas_por_regiao.pdf');
  });

  it('gera XLSX e HTML com os dados filtrados', async () => {
    const x = await run(viewer, { params, format: 'xlsx' });
    expect(x.raw.subarray(0, 2).toString()).toBe('PK');
    const h = await run(viewer, { params: { regiao: 'Norte', ini: '2026-01-01' }, format: 'html' });
    const html = h.raw.toString('utf8');
    expect(html).toContain('Vendas Norte desde 01/01/2026');
    expect(html).not.toContain('Vendas Sul');
  });

  it('parâmetros inválidos ou ausentes: 400 antes de tocar no banco do cliente', async () => {
    const missing = await run(viewer, { params: { regiao: 'Sul' } });
    expect(missing.status).toBe(400);
    expect(missing.json.error.code).toBe('INVALID_PARAMETERS');
    expect((await run(viewer, { params: { regiao: 'Sul', ini: 'ontem' } })).status).toBe(400);
  });

  it('injeção via parâmetro não retorna dados nem quebra', async () => {
    const r = await run(viewer, { params: { regiao: "Sul' OR '1'='1", ini: '2026-01-01' }, format: 'html' });
    expect(r.status).toBe(200);
    expect(r.headers['x-row-count']).toBe('0');
  });

  it('usuário comum só executa a versão publicada', async () => {
    expect((await run(viewer, { params, version: 2 })).status).toBe(403);
  });

  it('usuário sem liberação não executa; visibilidade all_users libera todos', async () => {
    expect((await run(viewer2, { params })).status).toBe(404);
    await t.call('PATCH', `/reports/${ids.report}`, { token: designer, body: { visibility: 'all_users' } });
    expect((await run(viewer2, { params })).status).toBe(200);
    await t.call('PATCH', `/reports/${ids.report}`, { token: designer, body: { visibility: 'restricted' } });
    expect((await run(viewer2, { params })).status).toBe(404);
  });

  it('designer executa rascunho; despublicar bloqueia usuário comum', async () => {
    expect((await run(designer, { params, version: 2, format: 'html' })).status).toBe(200);
    await t.call('POST', `/reports/${ids.report}/unpublish`, { token: designer });
    expect((await run(viewer, { params })).status).toBe(404);
    expect((await t.call('GET', '/catalog', { token: viewer })).json).toEqual([]);
    await t.call('POST', `/reports/${ids.report}/publish`, { token: designer, body: { version: 4 } });
  });

  it('limite de linhas devolve 422 ROW_LIMIT e registra o erro', async () => {
    const original = t.config.maxRows;
    t.config.maxRows = 5;
    const r = await run(viewer, { params });
    t.config.maxRows = original;
    expect(r.status).toBe(422);
    expect(r.json.error.code).toBe('ROW_LIMIT');
    const last = (await t.call('GET', '/executions', { token: viewer })).json[0];
    expect(last).toMatchObject({ status: 'error' });
  });

  it('histórico: usuário comum vê só o seu; designer vê todos', async () => {
    const mine = (await t.call('GET', '/executions', { token: viewer })).json;
    expect(mine.length).toBeGreaterThan(3);
    expect(mine.every((e: any) => e.userName === 'vera')).toBe(true);
    expect(mine.some((e: any) => e.status === 'success' && e.rowCount > 0)).toBe(true);
    expect((await t.call('GET', '/executions', { token: viewer2 })).json.every((e: any) => e.userName === 'vitor')).toBe(true);
    const all = (await t.call('GET', '/executions', { token: designer })).json;
    expect(new Set(all.map((e: any) => e.userName)).size).toBeGreaterThan(1);
  });

  it('12 execuções simultâneas (limite da conexão = 4) terminam todas com sucesso', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => run(viewer, { params, format: 'html' })));
    expect(results.every((r) => r.status === 200)).toBe(true);
  });
});

describe('preview do designer', () => {
  const params = { regiao: 'Sul', ini: '2026-01-01' };
  const preview = (token: string, body: object) => t.call('POST', `/reports/${ids.report}/preview`, { token, body });

  it('roda um template NÃO salvo com dados reais e devolve HTML paginado', async () => {
    const draft = salesTemplate('Rascunho não salvo');
    (draft.bands.title.elements[0] as any).text = 'RASCUNHO {{ P.regiao }}';
    const r = await preview(designer, { template: draft, params });
    expect(r.status).toBe(200);
    expect(r.json.html).toContain('RASCUNHO Sul');
    expect(r.json.html).toContain('<section class="g-page"');
    expect(r.json.rowCount).toBeGreaterThan(50);
    expect(r.json.truncated).toBe(false);
    expect(r.json.pageCount).toBeGreaterThanOrEqual(1);
  });

  it('limite de linhas: trunca e avisa', async () => {
    const r = await preview(designer, { template: salesTemplate('x'), params, limit: 10 });
    expect(r.json).toMatchObject({ rowCount: 10, truncated: true });
  });

  it('só TI; template inválido dá 422 com caminho; parâmetro ausente dá 400', async () => {
    expect((await preview(viewer, { template: salesTemplate('x'), params })).status).toBe(403);
    const bad = salesTemplate('x') as any;
    bad.bands.detail.elements[0].text = '{{ F.produto + }}';
    const r = await preview(designer, { template: bad, params });
    expect(r.status).toBe(422);
    expect(r.json.error.details[0].path).toBe('bands.detail.elements.0.text');
    expect((await preview(designer, { template: salesTemplate('x'), params: {} })).status).toBe(400);
  });
});

describe('segurança e auditoria', () => {
  it('desativar um usuário invalida o token na hora', async () => {
    expect((await t.call('GET', '/auth/me', { token: viewer2 })).status).toBe(200);
    await t.call('PATCH', `/users/${ids.viewer2}`, { token: admin, body: { active: false } });
    expect((await t.call('GET', '/auth/me', { token: viewer2 })).status).toBe(401);
    expect((await t.call('POST', '/auth/login', { body: { email: 'vitor@example.com', password: 'senha-forte-1' } })).status).toBe(401);
  });

  it('auditoria registra as operações e nunca contém senhas', async () => {
    const log = await t.db.query('SELECT action, entity, detail FROM audit_log');
    const actions = log.map((l: any) => `${l.action}:${l.entity}`);
    for (const a of ['login:user', 'login_failed:user', 'create:connection', 'create:dataset', 'create:report', 'publish:report', 'execute:report', 'set_grants:report']) {
      expect(actions, a).toContain(a);
    }
    const dump = JSON.stringify(log);
    for (const secret of ['gz_pass', 'senha-forte-1', ADMIN_PASSWORD, 'senha-errada-zzz']) expect(dump).not.toContain(secret);
  });

  it('rota inexistente e id malformado', async () => {
    expect((await t.call('GET', '/nao-existe', { token: admin })).status).toBe(404);
    expect((await t.call('GET', '/reports/nao-e-uuid', { token: designer })).status).toBe(400);
  });

  it('excluir o relatório remove versões e permissões; depois dataset e conexão podem ser excluídos', async () => {
    expect((await t.call('DELETE', `/reports/${ids.report}`, { token: designer })).status).toBe(204);
    expect((await t.db.one('SELECT count(*)::int AS n FROM report_versions')).n).toBe(0);
    expect((await t.call('DELETE', `/datasets/${ids.ds}`, { token: designer })).status).toBe(204);
    expect((await t.call('DELETE', `/connections/${ids.conn}`, { token: designer })).status).toBe(204);
  });
});
