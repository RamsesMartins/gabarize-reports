import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_PASSWORD, seedCustomerData, startApp } from './helpers';

let t: Awaited<ReturnType<typeof startApp>>;
let designer: string, viewer: string, connId: string, reportId: string;
const DB = { dialect: 'postgres', host: '127.0.0.1', port: 55433, database: 'gz', username: 'gz', password: 'gz_pass' };

const LOOKUP_REGIAO = 'SELECT DISTINCT regiao AS value, upper(regiao) AS label FROM public.gz_sales ORDER BY 1';
const LOOKUP_PRODUTO = 'SELECT DISTINCT produto AS value FROM public.gz_sales WHERE $X{IN, regiao, regioes} ORDER BY 1';
const SQL = 'SELECT regiao, produto FROM public.gz_sales WHERE $X{IN, regiao, regioes} AND $X{IN, produto, produtos} ORDER BY id';

const template = (parameters: unknown[]) => ({
  schemaVersion: 1, name: 'Listas', fields: [{ name: 'regiao', type: 'string' }, { name: 'produto', type: 'string' }], parameters,
  bands: { detail: { height: 14, elements: [{ type: 'text', x: 0, y: 0, width: 300, height: 14, text: 'L={{ F.regiao }}/{{ F.produto }}' }] } },
});
const PARAMS = [
  { name: 'regioes', type: 'string', multiple: true, lookup: { sql: LOOKUP_REGIAO } },
  { name: 'produtos', type: 'string', multiple: true, lookup: { sql: LOOKUP_PRODUTO } },
];
const lookup = (token: string, body: unknown) => t.call('POST', `/reports/${reportId}/lookup`, { token, body });

beforeAll(async () => {
  await seedCustomerData();
  t = await startApp();
  const admin = await t.login('admin@example.com', ADMIN_PASSWORD);
  const mk = (email: string, role: string) => t.call('POST', '/users', { token: admin, body: { email, name: email.split('@')[0], password: 'senha-forte-1', role } });
  await mk('dani@example.com', 'designer'); await mk('vera@example.com', 'viewer'); await mk('outro@example.com', 'viewer');
  designer = await t.login('dani@example.com', 'senha-forte-1'); viewer = await t.login('vera@example.com', 'senha-forte-1');
  connId = (await t.call('POST', '/connections', { token: designer, body: { name: 'Vendas', ...DB } })).json.id;
  reportId = (await t.call('POST', '/reports', { token: designer, body: { name: 'Com listas', visibility: 'all_users', source: { connectionId: connId, sql: SQL } } })).json.id;
  const saved = await t.call('POST', `/reports/${reportId}/versions`, { token: designer, body: { template: template(PARAMS), source: { connectionId: connId, sql: SQL } } });
  expect(saved.status).toBe(201);
  await t.call('POST', `/reports/${reportId}/publish`, { token: designer, body: { version: saved.json.version } });
}, 60_000);
afterAll(async () => { await t?.cleanup(); });

describe('parâmetros com lista vinda de consulta', () => {
  it('o catálogo mostra a lista sem a SQL e informa as dependências', async () => {
    const cat = (await t.call('GET', '/catalog', { token: viewer })).json.find((r: any) => r.id === reportId);
    expect(JSON.stringify(cat)).not.toContain('gz_sales');
    expect(cat.parameters[0].lookup).toEqual({ dependsOn: [] });
    expect(cat.parameters[1].lookup).toEqual({ dependsOn: ['regioes'] });
    expect(cat.parameters[1].multiple).toBe(true);
  });

  it('quem executa busca as opções (valor + rótulo)', async () => {
    const r = await lookup(viewer, { parameter: 'regioes' });
    expect(r.status).toBe(200);
    expect(r.json.options.length).toBeGreaterThan(1);
    expect(r.json.options[0]).toEqual({ value: expect.any(String), label: r.json.options[0].value.toUpperCase() });
  });

  it('lista dependente: sem o outro parâmetro pede para informar; com ele, filtra', async () => {
    const miss = await lookup(viewer, { parameter: 'produtos' });
    // $X{IN} aceita vazio (1=1), mas o parâmetro de que depende precisa estar preenchido
    expect(miss.status).toBe(409); expect(miss.json.error.code).toBe('NEEDS_PARAMS');
    const all = (await lookup(viewer, { parameter: 'regioes' })).json.options.map((o: any) => o.value);
    const one = await lookup(viewer, { parameter: 'produtos', params: { regioes: [all[0]] } });
    const every = await lookup(viewer, { parameter: 'produtos', params: { regioes: all } });
    expect(one.status).toBe(200);
    expect(one.json.options.length).toBeLessThanOrEqual(every.json.options.length);
    expect(one.json.options[0].label).toBe(one.json.options[0].value); // sem coluna de rótulo: usa o valor
  });

  it('parâmetro sem lista, desconhecido, ou relatório inacessível → 404', async () => {
    expect((await lookup(viewer, { parameter: 'nada' })).status).toBe(404);
    const other = await t.login('outro@example.com', 'senha-forte-1');
    const hidden = (await t.call('POST', '/reports', { token: designer, body: { name: 'Restrito', source: { connectionId: connId, sql: SQL }, template: template(PARAMS) } })).json.id;
    expect((await t.call('POST', `/reports/${hidden}/lookup`, { token: other, body: { parameter: 'regioes' } })).status).toBe(404);
  });

  it('viewer não testa rascunho (template/consulta próprios)', async () => {
    const r = await lookup(viewer, { parameter: 'regioes', template: template(PARAMS) });
    expect(r.status).toBe(403);
    const d = await lookup(designer, { parameter: 'regioes', template: template([{ name: 'regioes', type: 'string', lookup: { sql: 'SELECT 1 AS value' } }]), source: { connectionId: connId, sql: SQL } });
    expect(d.status).toBe(200); expect(d.json.options).toEqual([{ value: 1, label: '1' }]);
  });

  it('executa com seleção múltipla: só as regiões escolhidas; vazio = todas', async () => {
    const regs = (await lookup(viewer, { parameter: 'regioes' })).json.options.map((o: any) => o.value);
    const html = async (params: unknown) => {
      const r = await t.call('POST', `/reports/${reportId}/execute`, { token: viewer, body: { format: 'html', wait: 20, params } });
      expect(r.status).toBe(200);
      return r.raw.toString('utf8');
    };
    const only = await html({ regioes: [regs[0]] });
    expect(only).toContain(`L=${regs[0]}/`);
    for (const other of regs.slice(1)) expect(only).not.toContain(`L=${other}/`);
    const all = await html({});
    for (const reg of regs) expect(all).toContain(`L=${reg}/`);
  });

  it('salvar valida a consulta da lista', async () => {
    const save = (parameters: unknown[]) => t.call('POST', `/reports/${reportId}/versions`, { token: designer, body: { template: template(parameters) } });
    const w = (sql: string, extra: object = {}) => ({ name: 'regioes', type: 'string', lookup: { sql }, ...extra });
    expect((await save([w('DELETE FROM public.gz_sales')])).status).toBe(422);
    const undeclared = await save([w('SELECT 1 WHERE $P{fantasma} IS NULL')]);
    expect(undeclared.status).toBe(422); expect(undeclared.json.error.code).toBe('INVALID_LOOKUP');
    expect((await save([w('SELECT 1 WHERE $P{regioes} IS NULL')])).json.error.code).toBe('INVALID_LOOKUP'); // depende de si mesma
    expect((await save([w('   ')])).json.error.code).toBe('INVALID_LOOKUP');
    const cycle = await save([w('SELECT 1 WHERE $P{b} IS NULL'), { name: 'b', type: 'string', lookup: { sql: 'SELECT 1 WHERE $P{regioes} IS NULL' } }]);
    expect(cycle.json.error.message).toMatch(/ciclo/);
    expect((await save(PARAMS)).status).toBe(201);
  });
});
