import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_PASSWORD, seedCustomerData, startApp } from './helpers';

let t: Awaited<ReturnType<typeof startApp>>;
let designer: string, viewer: string, connId: string;
const DB = { dialect: 'postgres', host: '127.0.0.1', port: 55433, database: 'gz', username: 'gz', password: 'gz_pass' };
const SQL = 'SELECT regiao, produto, valor, dt FROM public.gz_sales WHERE dt >= $P{ini} ORDER BY id';

beforeAll(async () => {
  await seedCustomerData();
  t = await startApp();
  const admin = await t.login('admin@example.com', ADMIN_PASSWORD);
  const mk = (email: string, role: string) => t.call('POST', '/users', { token: admin, body: { email, name: email.split('@')[0], password: 'senha-forte-1', role } });
  await mk('dani@example.com', 'designer'); await mk('vera@example.com', 'viewer');
  designer = await t.login('dani@example.com', 'senha-forte-1'); viewer = await t.login('vera@example.com', 'senha-forte-1');
  connId = (await t.call('POST', '/connections', { token: designer, body: { name: 'Vendas', ...DB } })).json.id;
}, 60_000);
afterAll(async () => { await t?.cleanup(); });

describe('relatório com consulta própria (sem dataset pré-cadastrado)', () => {
  let rep: any;

  it('cria só com a conexão: nasce sem consulta e não aparece em Datasets', async () => {
    const r = await t.call('POST', '/reports', { token: designer, body: { name: 'Sem dataset', source: { connectionId: connId } } });
    expect(r.status).toBe(201);
    const src = (await t.call('GET', `/reports/${r.json.id}/source`, { token: designer })).json;
    expect(src).toMatchObject({ connectionId: connId, sql: '', fields: [], embedded: true, sharedWith: 0 });
    expect((await t.call('GET', '/datasets', { token: designer })).json).toEqual([]);
  });

  it('não publica enquanto a consulta não foi definida', async () => {
    const id = (await t.call('GET', '/reports', { token: designer })).json[0].id;
    const r = await t.call('POST', `/reports/${id}/publish`, { token: designer, body: { version: 1 } });
    expect(r.status).toBe(422);
    expect(r.json.error.code).toBe('NO_SOURCE');
  });

  it('cria já com SQL: campos e parâmetros vêm da consulta', async () => {
    const r = await t.call('POST', '/reports', { token: designer, body: { name: 'Vendas próprias', source: { connectionId: connId, sql: SQL } } });
    expect(r.status).toBe(201);
    rep = r.json;
    const tpl = (await t.call('GET', `/reports/${rep.id}/versions/1`, { token: designer })).json.template;
    expect(tpl.fields.map((f: any) => f.name)).toEqual(['regiao', 'produto', 'valor', 'dt']);
    expect(tpl.parameters.map((p: any) => p.name)).toEqual(['ini']);
  });

  it('exige conexão ou dataset; SQL de escrita é recusado sem criar nada', async () => {
    expect((await t.call('POST', '/reports', { token: designer, body: { name: 'x' } })).status).toBe(400);
    const bad = await t.call('POST', '/reports', { token: designer, body: { name: 'Ruim', source: { connectionId: connId, sql: 'DELETE FROM gz_sales' } } });
    expect(bad.status).toBe(422);
    expect((await t.call('GET', '/reports', { token: designer })).json.some((r: any) => r.name === 'Ruim')).toBe(false);
  });

  it('testa conexão + SQL antes de salvar: campos, parâmetros e linhas', async () => {
    const r = await t.call('POST', '/source/preview', { token: designer, body: { connectionId: connId, sql: SQL, params: { ini: '2026-01-20' }, paramTypes: { ini: 'date' }, limit: 5 } });
    expect(r.status).toBe(200);
    expect(r.json.fields.map((f: any) => f.name)).toEqual(['regiao', 'produto', 'valor', 'dt']);
    expect(r.json.parameters).toEqual(['ini']);
    expect(r.json.rows).toHaveLength(5);
    const guard = await t.call('POST', '/source/preview', { token: designer, body: { connectionId: connId, sql: "SELECT pg_read_file('/etc/passwd')" } });
    expect(guard.status).toBe(422);
    expect((await t.call('POST', '/source/preview', { token: viewer, body: { connectionId: connId, sql: SQL } })).status).toBe(403);
  });

  it('edita a consulta dentro do relatório e o relatório publica e executa', async () => {
    const put = await t.call('PUT', `/reports/${rep.id}/source`, { token: designer, body: { connectionId: connId, sql: 'SELECT regiao, valor FROM public.gz_sales WHERE regiao = $P{regiao}' } });
    expect(put.status).toBe(200);
    expect(put.json.fields.map((f: any) => f.name)).toEqual(['regiao', 'valor']);
    expect(put.json.parameters).toEqual(['regiao']);
    // o template ainda declara `ini`: publicar exige declarar `regiao`
    const tpl = (await t.call('GET', `/reports/${rep.id}/versions/1`, { token: designer })).json.template;
    tpl.parameters = [{ name: 'regiao', type: 'string', required: true }];
    tpl.fields = put.json.fields.map((f: any) => ({ name: f.name, type: f.type }));
    tpl.bands.detail.elements = [{ type: 'text', x: 0, y: 0, width: 200, height: 14, text: '{{ F.regiao }} {{ F.valor }}' }];
    tpl.bands.columnHeader = undefined; tpl.bands.pageFooter = undefined; tpl.bands.title = undefined;
    const v = (await t.call('POST', `/reports/${rep.id}/versions`, { token: designer, body: { template: tpl } })).json.version;
    expect((await t.call('POST', `/reports/${rep.id}/publish`, { token: designer, body: { version: v } })).status).toBe(200);
    await t.call('PATCH', `/reports/${rep.id}`, { token: designer, body: { visibility: 'all_users' } });
    const run = await t.call('POST', `/reports/${rep.id}/execute`, { token: viewer, body: { params: { regiao: 'Sul' }, format: 'html', wait: 20 } });
    expect(run.status).toBe(200);
    expect(run.raw.toString()).toContain('Sul');
  });

  it('dataset compartilhado: pede escolha; "own" cria consulta própria sem afetar os outros', async () => {
    const ds = (await t.call('POST', '/datasets', { token: designer, body: { name: 'Compartilhado', connectionId: connId, sql: 'SELECT regiao FROM public.gz_sales' } })).json;
    const a = (await t.call('POST', '/reports', { token: designer, body: { name: 'A', datasetId: ds.id } })).json;
    const b = (await t.call('POST', '/reports', { token: designer, body: { name: 'B', datasetId: ds.id } })).json;
    const body = { connectionId: connId, sql: 'SELECT produto FROM public.gz_sales' };
    const ask = await t.call('PUT', `/reports/${a.id}/source`, { token: designer, body });
    expect(ask.status).toBe(409);
    expect(ask.json.error.code).toBe('SHARED_DATASET');
    expect((await t.call('GET', `/reports/${a.id}/source`, { token: designer })).json.sharedWith).toBe(1);
    const own = await t.call('PUT', `/reports/${a.id}/source`, { token: designer, body: { ...body, mode: 'own' } });
    expect(own.status).toBe(200);
    expect(own.json.embedded).toBe(true);
    expect((await t.call('GET', `/reports/${b.id}/source`, { token: designer })).json.sql).toBe('SELECT regiao FROM public.gz_sales'); // B intacto
    expect((await t.call('GET', '/datasets', { token: designer })).json.map((d: any) => d.name)).toEqual(['Compartilhado']);
  });

  it('excluir o relatório apaga a consulta própria (e só ela)', async () => {
    const before = (await t.db.one<{ n: number }>('SELECT count(*)::int AS n FROM datasets'))!.n;
    expect((await t.call('DELETE', `/reports/${rep.id}`, { token: designer })).status).toBe(204);
    const after = (await t.db.one<{ n: number }>('SELECT count(*)::int AS n FROM datasets'))!.n;
    expect(after).toBe(before - 1);
    expect((await t.db.one<{ n: number }>("SELECT count(*)::int AS n FROM datasets WHERE name = 'Compartilhado'"))!.n).toBe(1);
  });
});
