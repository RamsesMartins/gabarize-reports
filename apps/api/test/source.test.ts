import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_PASSWORD, seedCustomerData, startApp } from './helpers';

let t: Awaited<ReturnType<typeof startApp>>;
let designer: string, viewer: string, connId: string;
const DB = { dialect: 'postgres', host: '127.0.0.1', port: 55433, database: 'gz', username: 'gz', password: 'gz_pass' };
const SQL = 'SELECT regiao, produto, valor, dt FROM public.gz_sales WHERE dt >= $P{ini} ORDER BY id';
const Q = (id: number) => `SELECT regiao FROM public.gz_sales WHERE id = ${id}`; // id 1 → Sul, id 2 → Leste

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

/** Template mínimo que mostra F.regiao no detalhe. */
const regiaoTemplate = (name: string) => ({
  schemaVersion: 1, name, fields: [{ name: 'regiao', type: 'string' }],
  bands: { detail: { height: 14, elements: [{ type: 'text', x: 0, y: 0, width: 200, height: 14, text: 'REG={{ F.regiao }}' }] } },
});
const version = async (id: string, v: number) => (await t.call('GET', `/reports/${id}/versions/${v}`, { token: designer })).json;
const run = (id: string) => t.call('POST', `/reports/${id}/execute`, { token: viewer, body: { format: 'html', wait: 20 } });
const saveVersion = (id: string, source?: unknown) => t.call('POST', `/reports/${id}/versions`, { token: designer, body: { template: regiaoTemplate('r'), source } });

describe('consulta própria: nasce sem dataset', () => {
  it('cria só com a conexão: a versão 1 tem a conexão e SQL vazio; nada em Datasets', async () => {
    const r = await t.call('POST', '/reports', { token: designer, body: { name: 'Sem dataset', source: { connectionId: connId } } });
    expect(r.status).toBe(201);
    expect((await version(r.json.id, 1)).source).toMatchObject({ connectionId: connId, sql: '', datasetName: null });
    expect((await t.call('GET', '/datasets', { token: designer })).json).toEqual([]);
  });

  it('não publica sem consulta', async () => {
    const id = (await t.call('GET', '/reports', { token: designer })).json[0].id;
    const r = await t.call('POST', `/reports/${id}/publish`, { token: designer, body: { version: 1 } });
    expect(r.status).toBe(422);
    expect(r.json.error.code).toBe('NO_SOURCE');
  });

  it('exige conexão ou dataset; SQL de escrita não cria nada', async () => {
    expect((await t.call('POST', '/reports', { token: designer, body: { name: 'x' } })).status).toBe(400);
    const bad = await t.call('POST', '/reports', { token: designer, body: { name: 'Ruim', source: { connectionId: connId, sql: 'DELETE FROM gz_sales' } } });
    expect(bad.status).toBe(422);
    expect((await t.call('GET', '/reports', { token: designer })).json.some((r: any) => r.name === 'Ruim')).toBe(false);
  });

  it('testa conexão + SQL antes de salvar (campos, parâmetros, linhas); usuário comum não pode', async () => {
    const r = await t.call('POST', '/source/preview', { token: designer, body: { connectionId: connId, sql: SQL, params: { ini: '2026-01-20' }, paramTypes: { ini: 'date' }, limit: 5 } });
    expect(r.status).toBe(200);
    expect(r.json.fields.map((f: any) => f.name)).toEqual(['regiao', 'produto', 'valor', 'dt']);
    expect(r.json.parameters).toEqual(['ini']);
    expect(r.json.rows).toHaveLength(5);
    expect((await t.call('POST', '/source/preview', { token: designer, body: { connectionId: connId, sql: "SELECT pg_read_file('/etc/passwd')" } })).status).toBe(422);
    expect((await t.call('POST', '/source/preview', { token: viewer, body: { connectionId: connId, sql: SQL } })).status).toBe(403);
  });
});

describe('a consulta é versionada junto com o layout', () => {
  let id: string;

  it('versão publicada executa a SUA consulta; o rascunho novo não muda nada para quem executa', async () => {
    id = (await t.call('POST', '/reports', { token: designer, body: { name: 'Versionado', visibility: 'all_users', source: { connectionId: connId, sql: Q(1) }, template: regiaoTemplate('Versionado') } })).json.id;
    expect((await t.call('POST', `/reports/${id}/publish`, { token: designer, body: { version: 1 } })).status).toBe(200);
    expect((await run(id)).raw.toString()).toContain('REG=Sul');

    const v2 = await saveVersion(id, { connectionId: connId, sql: Q(2) });
    expect(v2.status).toBe(201);
    expect(v2.json.version).toBe(2);
    // v2 é só rascunho: quem executa continua vendo a consulta da v1
    expect((await run(id)).raw.toString()).toContain('REG=Sul');
    expect((await run(id)).raw.toString()).not.toContain('REG=Leste');
  });

  it('publicar a v2 passa a executar a consulta da v2; cada versão guarda a sua', async () => {
    expect((await t.call('POST', `/reports/${id}/publish`, { token: designer, body: { version: 2 } })).status).toBe(200);
    expect((await run(id)).raw.toString()).toContain('REG=Leste');
    expect((await version(id, 1)).source.sql).toBe(Q(1));
    expect((await version(id, 2)).source.sql).toBe(Q(2));
    // voltar a publicar a v1 traz a consulta antiga de volta
    await t.call('POST', `/reports/${id}/publish`, { token: designer, body: { version: 1 } });
    expect((await run(id)).raw.toString()).toContain('REG=Sul');
  });

  it('designer executa uma versão específica com a consulta dela', async () => {
    const r = await t.call('POST', `/reports/${id}/execute`, { token: designer, body: { version: 2, format: 'html', wait: 20 } });
    expect(r.raw.toString()).toContain('REG=Leste');
  });

  it('salvar versão valida a consulta (somente leitura) e a conexão', async () => {
    const bad = await saveVersion(id, { connectionId: connId, sql: 'DELETE FROM gz_sales' });
    expect(bad.status).toBe(422);
    expect(bad.json.error.code).toBe('FORBIDDEN_SQL');
    expect((await saveVersion(id, { connectionId: '00000000-0000-4000-8000-000000000000', sql: Q(1) })).status).toBe(404);
    expect((await t.call('GET', `/reports/${id}/versions`, { token: designer })).json).toHaveLength(2); // nada foi salvo
  });

  it('publicação confere os parâmetros da consulta DA VERSÃO', async () => {
    const v = (await saveVersion(id, { connectionId: connId, sql: 'SELECT regiao FROM public.gz_sales WHERE regiao = $P{regiao}' })).json.version;
    const r = await t.call('POST', `/reports/${id}/publish`, { token: designer, body: { version: v } });
    expect(r.status).toBe(422);
    expect(r.json.error.code).toBe('MISSING_PARAMETERS');
  });

  it('conexão usada só pela consulta de uma versão não pode ser excluída', async () => {
    const other = (await t.call('POST', '/connections', { token: designer, body: { name: 'Outra', ...DB } })).json.id;
    await saveVersion(id, { connectionId: other, sql: Q(1) });
    const del = await t.call('DELETE', `/connections/${other}`, { token: designer });
    expect(del.status).toBe(409);
    expect(del.json.error.code).toBe('IN_USE');
  });

  it('preview do designer usa a consulta do rascunho, sem salvar', async () => {
    const r = await t.call('POST', `/reports/${id}/preview`, { token: designer, body: { template: regiaoTemplate('p'), source: { connectionId: connId, sql: Q(2) } } });
    expect(r.status).toBe(200);
    expect(r.json.html).toContain('REG=Leste');
    const none = await t.call('POST', `/reports/${id}/preview`, { token: designer, body: { template: regiaoTemplate('p'), source: { connectionId: connId, sql: '' } } });
    expect(none.json.error.code).toBe('NO_SOURCE');
  });
});

describe('dataset compartilhado continua funcionando', () => {
  it('versão sem consulta usa o dataset; salvar com consulta passa a usar a própria, sem afetar os outros relatórios', async () => {
    const ds = (await t.call('POST', '/datasets', { token: designer, body: { name: 'Compartilhado', connectionId: connId, sql: Q(1) } })).json;
    const a = (await t.call('POST', '/reports', { token: designer, body: { name: 'A', visibility: 'all_users', datasetId: ds.id, template: regiaoTemplate('A') } })).json;
    const b = (await t.call('POST', '/reports', { token: designer, body: { name: 'B', visibility: 'all_users', datasetId: ds.id, template: regiaoTemplate('B') } })).json;
    expect((await version(a.id, 1)).source).toMatchObject({ sql: Q(1), datasetName: 'Compartilhado' });
    await t.call('POST', `/reports/${a.id}/publish`, { token: designer, body: { version: 1 } });
    await t.call('POST', `/reports/${b.id}/publish`, { token: designer, body: { version: 1 } });

    const v2 = (await saveVersion(a.id, { connectionId: connId, sql: Q(2) })).json.version;
    await t.call('POST', `/reports/${a.id}/publish`, { token: designer, body: { version: v2 } });
    expect((await run(a.id)).raw.toString()).toContain('REG=Leste');
    expect((await run(b.id)).raw.toString()).toContain('REG=Sul'); // B intacto
    expect((await version(a.id, 1)).source.datasetName).toBe('Compartilhado'); // v1 continua no dataset
    expect((await version(a.id, v2)).source.datasetName).toBeNull();
  });
});

describe('limpeza', () => {
  it('excluir o relatório apaga a consulta própria (e só ela)', async () => {
    const own = (await t.call('POST', '/reports', { token: designer, body: { name: 'Descartável', source: { connectionId: connId, sql: Q(1) } } })).json.id;
    const before = (await t.db.one<{ n: number }>('SELECT count(*)::int AS n FROM datasets'))!.n;
    expect((await t.call('DELETE', `/reports/${own}`, { token: designer })).status).toBe(204);
    expect((await t.db.one<{ n: number }>('SELECT count(*)::int AS n FROM datasets'))!.n).toBe(before - 1);
    expect((await t.db.one<{ n: number }>("SELECT count(*)::int AS n FROM datasets WHERE name = 'Compartilhado'"))!.n).toBe(1);
  });
});
