// Teste de carga HTTP: N usuários simultâneos (login → catálogo → executa relatório → baixa o arquivo).
// Uso: BASE=http://127.0.0.1:3000 ADMIN_EMAIL=... ADMIN_PASSWORD=... \
//      DB_HOST=host.docker.internal DB_PORT=53307 DB_NAME=varejo DB_USER=gz_ro DB_PASS=gz_ro_pass \
//      USERS=300 node deploy/loadtest/load.mjs
// Cria um relatório de teste "LOADTEST" e usuários loadtest-N@loadtest.local (use numa instalação de teste!).
const E = process.env;
const BASE = E.BASE ?? 'http://127.0.0.1:3000';
const N = Number(E.USERS ?? 300);
const FORMAT = E.FORMAT ?? 'pdf';
const PASS = 'loadtest-Senha-1';

const call = async (method, path, { token, body } = {}) => {
  const t = performance.now();
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const ms = performance.now() - t;
  let json; try { json = JSON.parse(buf.toString()); } catch { /* binário */ }
  return { status: res.status, ms, json, bytes: buf.length };
};
const pct = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : 0);
const fmt = (n) => `${n.toFixed(0)} ms`;

// --- preparo (administrador)
const adm = (await call('POST', '/auth/login', { body: { email: E.ADMIN_EMAIL, password: E.ADMIN_PASSWORD } })).json?.token;
if (!adm) throw new Error('login do administrador falhou');
const conn = (await call('POST', '/connections', { token: adm, body: { name: `LOADTEST ${Date.now()}`, dialect: 'mysql', host: E.DB_HOST, port: Number(E.DB_PORT), database: E.DB_NAME, username: E.DB_USER, password: E.DB_PASS, maxConcurrent: 10, poolMax: 10 } })).json;
const ds = (await call('POST', '/datasets', { token: adm, body: { name: `LOADTEST vendas ${Date.now()}`, connectionId: conn.id, sql: 'SELECT l.nome AS loja, DATE(v.data_hora) AS dia, COUNT(*) AS vendas, SUM(v.total) AS total FROM vendas v JOIN lojas l ON l.id = v.loja_id WHERE v.data_hora >= $P{ini} AND v.data_hora < DATE_ADD($P{fim}, INTERVAL 1 DAY) GROUP BY l.nome, DATE(v.data_hora) ORDER BY dia, loja' } })).json;
if (!ds.id) throw new Error('dataset: ' + JSON.stringify(ds));
const rep = (await call('POST', '/reports', { token: adm, body: { name: `LOADTEST ${Date.now()}`, datasetId: ds.id, visibility: 'all_users' } })).json;
const tpl = (await call('GET', `/reports/${rep.id}/versions/1`, { token: adm })).json.template;
const pub = await call('POST', `/reports/${rep.id}/versions`, { token: adm, body: { template: tpl } });
await call('POST', `/reports/${rep.id}/publish`, { token: adm, body: { version: pub.json.version } });

console.log(`Criando ${N} usuários…`);
const tCreate = performance.now();
const emails = Array.from({ length: N }, (_, i) => `loadtest-${i}@loadtest.local`);
for (let i = 0; i < N; i += 20) {
  await Promise.all(emails.slice(i, i + 20).map((email) => call('POST', '/users', { token: adm, body: { email, name: email.split('@')[0], password: PASS, role: 'viewer' } })));
}
console.log(`  ok em ${fmt(performance.now() - tCreate)}`);

// --- carga: todos ao mesmo tempo
const stat = { login: [], catalog: [], execute: [] };
const errors = {};
const bad = (step, r) => { const k = `${step} → HTTP ${r.status} ${r.json?.error?.code ?? ''}`; errors[k] = (errors[k] ?? 0) + 1; };
const params = { ini: '2026-01-01', fim: '2026-03-31' };

console.log(`Disparando ${N} usuários simultâneos (formato ${FORMAT})…`);
const t0 = performance.now();
const results = await Promise.all(emails.map(async (email) => {
  const l = await call('POST', '/auth/login', { body: { email, password: PASS } });
  stat.login.push(l.ms); if (l.status !== 200) return bad('login', l), false;
  const token = l.json.token;
  const c = await call('GET', '/catalog', { token });
  stat.catalog.push(c.ms); if (c.status !== 200) return bad('catálogo', c), false;
  // com `wait` a resposta já é o arquivo; se não ficar pronto a tempo vem 202 e o cliente consulta
  let e = await call('POST', `/reports/${rep.id}/execute`, { token, body: { params, format: FORMAT, wait: 55 } });
  let ms = e.ms;
  if (e.status === 202) {
    const id = e.json.id;
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      const q = await call('GET', `/executions/${id}`, { token }); ms = performance.now() - t0;
      if (q.json?.status === 'success') break;
      if (q.json?.status === 'error' || q.json?.status === 'canceled') return bad('execução', { status: q.status, json: { error: { code: q.json.errorCode } } }), false;
    }
    e = await call('GET', `/executions/${id}/file`, { token });
  }
  stat.execute.push(ms); if (e.status !== 200 || e.bytes < 500) return bad('execução', e), false;
  return true;
}));
const total = performance.now() - t0;
const ok = results.filter(Boolean).length;

console.log(`\nResultado: ${ok}/${N} usuários concluíram o fluxo completo em ${(total / 1000).toFixed(1)} s`);
for (const [k, v] of Object.entries(stat)) if (v.length) console.log(`  ${k.padEnd(8)} n=${String(v.length).padStart(4)}  p50=${fmt(pct(v, 50)).padStart(8)}  p95=${fmt(pct(v, 95)).padStart(8)}  máx=${fmt(Math.max(...v)).padStart(8)}`);
if (Object.keys(errors).length) { console.log('Erros:'); for (const [k, v] of Object.entries(errors)) console.log(`  ${v}× ${k}`); }
process.exit(ok === N ? 0 : 1);
