import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnector, DatasourceManager, prepareQuery, type Connector, type Row } from '../../src';
import { DIALECTS, ENABLED, N, REGIOES, sampleRows } from './dialects';
import { seed } from './seed';

const collect = async (it: AsyncIterable<Row>) => {
  const out: Row[] = [];
  for await (const r of it) out.push(r);
  return out;
};

if (ENABLED.length === 0) {
  describe.skip('integração (defina GZ_INTEGRATION=postgres,mysql,mssql,oracle)', () => it('skip', () => {}));
}

describe.each(ENABLED)('integração: %s', (name) => {
  const cfg = DIALECTS[name]!;
  const d = cfg.dialect;
  let conn: Connector;

  beforeAll(async () => {
    await seed(cfg);
    conn = createConnector(cfg);
  }, 180_000);
  afterAll(async () => { await conn?.close(); });

  const SQL = 'SELECT id, regiao, produto, valor, dt FROM gz_sales WHERE regiao = $P{regiao} AND dt >= $P{ini} ORDER BY id';
  const q = (params: Record<string, unknown>, sql = SQL) => prepareQuery(sql, d, params, { ini: 'date' });

  it('test() conecta e informa a versão', async () => {
    const r = await conn.test();
    expect(r.ok).toBe(true);
    expect(r.serverVersion).toBeTruthy();
  });

  it('consulta com binds: filtra, tipa e preserva a ordem', async () => {
    const rows = await collect(conn.stream(q({ regiao: 'Sul', ini: '2026-01-10' })));
    const expected = sampleRows().filter((r) => r.regiao === 'Sul' && r.dt >= '2026-01-10');
    expect(rows.map((r) => r.id)).toEqual(expected.map((r) => r.id));
    expect(typeof rows[0]!.valor).toBe('number');
    expect(rows[0]!.valor).toBe(expected[0]!.valor);
    expect(Object.keys(rows[0]!)).toEqual(['id', 'regiao', 'produto', 'valor', 'dt']); // inclusive Oracle (minúsculas)
    if (d !== 'oracle') expect(rows[0]!.dt).toBe(expected[0]!.dt); // DATE sem fuso -> 'AAAA-MM-DD'
    else expect(rows[0]!.dt).toBeInstanceOf(Date);
  });

  it('injeção via parâmetro é tratada como dado', async () => {
    const rows = await collect(conn.stream(q({ regiao: "Sul' OR '1'='1", ini: '2026-01-01' })));
    expect(rows).toHaveLength(0);
    expect((await collect(conn.stream(q({ regiao: 'Sul', ini: '2026-01-01' })))).length).toBe(N / 5);
  });

  it('lê todas as linhas em streaming', async () => {
    const rows = await collect(conn.stream(prepareQuery('SELECT id FROM gz_sales ORDER BY id', d)));
    expect(rows).toHaveLength(N);
  });

  it('limite de linhas interrompe e o pool continua saudável', async () => {
    const sql = prepareQuery('SELECT id FROM gz_sales ORDER BY id', d);
    for (let i = 0; i < 3; i++) {
      await expect(collect(conn.stream(sql, { maxRows: 100 }))).rejects.toMatchObject({ code: 'ROW_LIMIT' });
    }
    expect((await collect(conn.stream(q({ regiao: 'Norte', ini: '2026-01-01' })))).length).toBe(N / 5);
  });

  it('timeout cancela consulta pesada', async () => {
    const heavy = prepareQuery('SELECT COUNT(*) AS c FROM gz_sales a, gz_sales b, gz_sales c WHERE a.valor + b.valor * c.valor > a.id', d);
    const t0 = Date.now();
    await expect(collect(conn.stream(heavy, { timeoutMs: 800 }))).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(Date.now() - t0).toBeLessThan(15_000);
    expect((await conn.test()).ok).toBe(true);
  }, 30_000);

  it('describe devolve as colunas sem trazer linhas', async () => {
    const cols = await conn.describe(q({ regiao: null, ini: null }));
    expect(cols.map((c) => c.name)).toEqual(['id', 'regiao', 'produto', 'valor', 'dt']);
    expect(cols.map((c) => c.type)).toEqual(['number', 'string', 'string', 'number', 'date']);
  });

  it('introspect lista tabela e colunas', async () => {
    const t = (await conn.introspect()).find((x) => x.name === 'gz_sales');
    expect(t).toBeTruthy();
    expect(t!.kind).toBe('table');
    expect(t!.columns.map((c) => c.name)).toEqual(['id', 'regiao', 'produto', 'valor', 'dt']);
    expect(t!.columns.find((c) => c.name === 'dt')!.type).toBe('date');
  });

  it('credencial inválida: erro de conexão sem vazar a senha', async () => {
    const bad = createConnector({ ...cfg, password: 'senha-errada-xyz' });
    const r = await bad.test();
    expect(r.ok).toBe(false);
    expect(r.error).not.toContain('senha-errada-xyz');
    await bad.close();
  }, 30_000);

  // MSSQL não tem transação somente leitura: lá a proteção é o usuário do banco + guardSql.
  it.skipIf(d === 'mssql')('o banco recusa escrita mesmo que o guardSql seja burlado', async () => {
    await expect(collect(conn.stream({ sql: 'DELETE FROM gz_sales WHERE id = 1', positional: [], named: {} }))).rejects.toThrow();
    expect((await collect(conn.stream(prepareQuery('SELECT COUNT(*) AS c FROM gz_sales', d))))[0]!.c).toBe(N);
  });

  it('manager: concorrência por conexão respeitada sob carga', async () => {
    const mgr = new DatasourceManager({ maxConcurrent: 3, queueWaitMs: 60_000 });
    let peak = 0;
    const sampler = setInterval(() => { peak = Math.max(peak, mgr.stats('c1')?.inUse ?? 0); }, 5);
    const results = await Promise.all(
      Array.from({ length: 20 }, async () =>
        (await collect(mgr.query('c1', cfg, { sql: SQL, params: { regiao: REGIOES[1], ini: '2026-01-01' }, paramTypes: { ini: 'date' } }))).length,
      ),
    );
    clearInterval(sampler);
    expect(results.every((n) => n === N / 5)).toBe(true);
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(3);
    expect(mgr.stats('c1')).toEqual({ inUse: 0, waiting: 0 });
    await mgr.closeAll();
  }, 60_000);
});

describe.each(ENABLED)('cancelamento (AbortSignal): %s', (name) => {
  const cfg = { ...DIALECTS[name]!, poolMax: 1 }; // 1 conexão: se o cancelamento falhar, a próxima consulta fica presa atrás da pesada
  const d = cfg.dialect;
  let conn: Connector;
  beforeAll(async () => { await seed(DIALECTS[name]!); conn = createConnector(cfg); }, 180_000);
  afterAll(async () => { await conn?.close(); }, 30_000);

  it('abort interrompe a consulta no banco e libera a conexão', async () => {
    const heavy = prepareQuery('SELECT COUNT(*) AS c FROM gz_sales a, gz_sales b, gz_sales c WHERE a.valor + b.valor * c.valor > a.id', d);
    const ac = new AbortController();
    const t0 = Date.now();
    setTimeout(() => ac.abort(), 600);
    await expect(collect(conn.stream(heavy, { signal: ac.signal, timeoutMs: 120_000 }))).rejects.toMatchObject({ code: 'CANCELED' });
    expect(Date.now() - t0).toBeLessThan(8_000);
    // com poolMax=1, só passa rápido se a consulta pesada realmente morreu no servidor
    const t1 = Date.now();
    const rows = await collect(conn.stream(prepareQuery('SELECT COUNT(*) AS c FROM gz_sales', d), { timeoutMs: 20_000 }));
    expect(Number(rows[0]!.c)).toBe(N);
    expect(Date.now() - t1).toBeLessThan(8_000);
  }, 60_000);

  it('abort durante a abertura da conexão (pool frio) também cancela — não pode "perder" o evento', async () => {
    const cold = createConnector(cfg);
    try {
      const heavy = prepareQuery('SELECT COUNT(*) AS c FROM gz_sales a, gz_sales b, gz_sales c WHERE a.valor + b.valor * c.valor > a.id', d);
      for (const abortAfterMs of [0, 5, 40, 150]) {
        const ac = new AbortController();
        setTimeout(() => ac.abort(), abortAfterMs);
        const t0 = Date.now();
        await expect(collect(cold.stream(heavy, { signal: ac.signal, timeoutMs: 120_000 }))).rejects.toMatchObject({ code: 'CANCELED' });
        expect(Date.now() - t0, `abort após ${abortAfterMs} ms`).toBeLessThan(8_000);
      }
      const rows = await collect(cold.stream(prepareQuery('SELECT COUNT(*) AS c FROM gz_sales', d), { timeoutMs: 20_000 }));
      expect(Number(rows[0]!.c)).toBe(N);
    } finally {
      await cold.close();
    }
  }, 90_000);

  it('sinal já abortado nem chega ao banco', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(collect(conn.stream(prepareQuery('SELECT 1 AS x FROM gz_sales', d), { signal: ac.signal }))).rejects.toMatchObject({ code: 'CANCELED' });
  });
});
