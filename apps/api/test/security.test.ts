import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOG_REDACT } from '../src/app';
import { ADMIN_PASSWORD, seedCustomerData, startApp } from './helpers';

let t: Awaited<ReturnType<typeof startApp>>;
let admin: string, designer: string, viewer: string;
const UUID = '00000000-0000-4000-8000-000000000000';
const DB = { dialect: 'postgres', host: '127.0.0.1', port: 55433, database: 'gz', username: 'gz', password: 'gz_pass' };

beforeAll(async () => {
  await seedCustomerData();
  t = await startApp();
  admin = await t.login('admin@example.com', ADMIN_PASSWORD);
  const mk = (email: string, role: string) => t.call('POST', '/users', { token: admin, body: { email, name: email.split('@')[0], password: 'senha-forte-1', role } });
  await mk('dani@example.com', 'designer');
  await mk('vera@example.com', 'viewer');
  designer = await t.login('dani@example.com', 'senha-forte-1');
  viewer = await t.login('vera@example.com', 'senha-forte-1');
}, 60_000);
afterAll(async () => { await t?.cleanup(); });

const concrete = (url: string) => url.replace(/:\w+/g, UUID);
const apiRoutes = () => t.app.routeTable.filter((r) => r.url.startsWith('/api/') && !['/api/health', '/api/auth/login'].includes(r.url));

describe('matriz de autorização (todas as rotas, geradas do próprio servidor)', () => {
  it('há rotas suficientes para o teste significar algo', () => {
    expect(apiRoutes().length).toBeGreaterThan(30);
  });

  it('nenhuma rota da API responde sem token (exceto login e health)', async () => {
    const open: string[] = [];
    for (const r of apiRoutes()) {
      const res = await t.app.inject({ method: r.method as never, url: concrete(r.url), payload: ['POST', 'PUT', 'PATCH'].includes(r.method) ? {} : undefined });
      if (res.statusCode !== 401) open.push(`${r.method} ${r.url} → ${res.statusCode}`);
    }
    expect(open).toEqual([]);
  });

  it('usuário comum só acessa as rotas de execução; o resto é 403', async () => {
    const VIEWER_OK = new Set([
      'GET /api/auth/me', 'GET /api/catalog', 'POST /api/reports/:id/execute', 'POST /api/reports/:id/lookup', 'GET /api/executions', 'GET /api/executions/:id',
      'GET /api/executions/:id/file', 'POST /api/executions/:id/cancel',
    ]);
    const leaked: string[] = [];
    for (const r of apiRoutes()) {
      if (VIEWER_OK.has(`${r.method} ${r.url}`)) continue;
      const res = await t.app.inject({ method: r.method as never, url: concrete(r.url), headers: { authorization: `Bearer ${viewer}` }, payload: ['POST', 'PUT', 'PATCH'].includes(r.method) ? {} : undefined });
      if (res.statusCode !== 403) leaked.push(`${r.method} ${r.url} → ${res.statusCode}`);
    }
    expect(leaked).toEqual([]);
  });

  it('TI (designer) não administra usuários', async () => {
    for (const r of apiRoutes().filter((x) => x.url.startsWith('/api/users') && x.method !== 'GET')) {
      const res = await t.app.inject({ method: r.method as never, url: concrete(r.url), headers: { authorization: `Bearer ${designer}` }, payload: {} });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(403);
    }
  });

  it('usuário desativado perde o acesso na hora, mesmo com token válido', async () => {
    const list = (await t.call('GET', '/users', { token: admin })).json as { id: string; email: string }[];
    const vera = list.find((u) => u.email === 'vera@example.com')!;
    expect((await t.call('GET', '/catalog', { token: viewer })).status).toBe(200);
    await t.call('PATCH', `/users/${vera.id}`, { token: admin, body: { active: false } });
    expect((await t.call('GET', '/catalog', { token: viewer })).status).toBe(401);
    await t.call('PATCH', `/users/${vera.id}`, { token: admin, body: { active: true } });
    expect((await t.call('GET', '/catalog', { token: viewer })).status).toBe(200);
  });

  it('token adulterado, "alg: none" e token de outro segredo são recusados', async () => {
    const [h, p] = viewer.split('.');
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${p}.`;
    const forged = `${h}.${p}.${'A'.repeat(43)}`;
    for (const tok of [none, forged, viewer.slice(0, -2) + 'xx']) expect((await t.call('GET', '/auth/me', { token: tok })).status).toBe(401);
  });
});

describe('cabeçalhos de segurança', () => {
  it('API: nosniff, sem frame, sem referrer, sem cache', async () => {
    const r = await t.call('GET', '/auth/me', { token: viewer });
    expect(r.headers).toMatchObject({
      'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
      'cross-origin-opener-policy': 'same-origin',
    });
    expect(r.headers['strict-transport-security']).toBeUndefined(); // só em HTTPS
  });

  it('HSTS aparece atrás de proxy HTTPS (X-Forwarded-Proto) quando se confia no proxy', async () => {
    const proxied = await startApp({ trustProxy: true });
    try {
      const res = await proxied.app.inject({ method: 'GET', url: '/api/health', headers: { 'x-forwarded-proto': 'https' } });
      expect(res.headers['strict-transport-security']).toContain('max-age=');
      const direct = await t.app.inject({ method: 'GET', url: '/api/health', headers: { 'x-forwarded-proto': 'https' } });
      expect(direct.headers['strict-transport-security']).toBeUndefined(); // sem trustProxy, o cabeçalho do cliente é ignorado
    } finally { await proxied.cleanup(); }
  }, 60_000);
});

describe('login: força bruta', () => {
  it('bloqueia a conta após N falhas (também com a senha certa) sem afetar as outras', async () => {
    for (let i = 0; i < 10; i++) expect((await t.call('POST', '/auth/login', { body: { email: 'dani@example.com', password: `errada${i}` } })).status).toBe(401);
    const locked = await t.call('POST', '/auth/login', { body: { email: 'dani@example.com', password: 'senha-forte-1' } });
    expect(locked.status).toBe(429);
    expect(locked.json.error.code).toBe('TOO_MANY_ATTEMPTS');
    expect((await t.call('POST', '/auth/login', { body: { email: 'DANI@example.com', password: 'senha-forte-1' } })).status).toBe(429); // maiúsculas não escapam
    expect((await t.call('POST', '/auth/login', { body: { email: 'vera@example.com', password: 'senha-forte-1' } })).status).toBe(200);
  });

  it('e-mail inexistente também é bloqueado (não revela quais contas existem)', async () => {
    for (let i = 0; i < 10; i++) await t.call('POST', '/auth/login', { body: { email: 'fantasma@example.com', password: 'x' } });
    const r = await t.call('POST', '/auth/login', { body: { email: 'fantasma@example.com', password: 'x' } });
    expect(r.status).toBe(429);
  });

  it('limite por IP é configurável (NAT corporativo)', async () => {
    const strict = await startApp({ loginRateMax: 3, loginLockMax: 100 });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await strict.call('POST', '/auth/login', { body: { email: `u${i}@example.com`, password: 'x' } })).status);
      expect(codes).toEqual([401, 401, 401, 429, 429]);
    } finally { await strict.cleanup(); }
  }, 60_000);
});

describe('erros de execução: o que cada perfil enxerga', () => {
  it('detalhe do banco só para o TI; usuário comum recebe frase genérica com código', async () => {
    const conn = (await t.call('POST', '/connections', { token: designer, body: { name: 'c', ...DB } })).json;
    const ds = (await t.call('POST', '/datasets', { token: designer, body: { name: 'd', connectionId: conn.id, sql: 'SELECT id, 1/(id-id) AS x FROM public.gz_sales WHERE dt >= $P{ini}' } })).json;
    const rep = (await t.call('POST', '/reports', { token: designer, body: { name: 'r', datasetId: ds.id, visibility: 'all_users' } })).json;
    const ver = (await t.call('GET', `/reports/${rep.id}/versions/1`, { token: designer })).json.template;
    ver.parameters = [{ name: 'ini', type: 'date', required: true }];
    const v = (await t.call('POST', `/reports/${rep.id}/versions`, { token: designer, body: { template: ver } })).json.version;
    expect((await t.call('POST', `/reports/${rep.id}/publish`, { token: designer, body: { version: v } })).status).toBe(200);

    const body = { params: { ini: '2026-01-01' }, format: 'html', wait: 15 };
    const asViewer = await t.call('POST', `/reports/${rep.id}/execute`, { token: viewer, body });
    expect(asViewer.json.error.code).toBe('QUERY');
    expect(asViewer.json.error.message).not.toMatch(/division|zero|gz_sales|public/i);
    expect(asViewer.json.error.message).toMatch(/Informe o código [0-9a-f]{8} ao setor de TI/);

    const asDesigner = await t.call('POST', `/reports/${rep.id}/execute`, { token: designer, body });
    expect(asDesigner.json.error.message).toMatch(/division by zero/i);

    // o mesmo vale para o histórico e para o detalhe da execução
    const hist = (await t.call('GET', '/executions', { token: viewer })).json as any[];
    const failed = hist.find((e) => e.status === 'error')!;
    expect(failed.error).not.toMatch(/division|zero/i);
    expect(JSON.stringify((await t.call('GET', `/executions/${failed.id}`, { token: viewer })).json)).not.toMatch(/division by zero/i);
    expect(JSON.stringify((await t.call('GET', '/executions', { token: designer })).json)).toMatch(/division by zero/i);
  }, 60_000);
});

describe('senhas e segredos', () => {
  it('nenhuma resposta da API contém senha de conexão, hash de senha ou a chave de criptografia', async () => {
    const conns = JSON.stringify((await t.call('GET', '/connections', { token: designer })).json);
    const users = JSON.stringify((await t.call('GET', '/users', { token: admin })).json);
    const blob = conns + users;
    expect(blob).not.toMatch(/gz_pass|password_hash|password_enc|scrypt/i);
    expect(blob).not.toContain(t.config.secretKey.toString('base64'));
  });

  it('a senha da conexão fica criptografada no banco (nunca em texto puro)', async () => {
    const row = await t.db.one<{ password_enc: string }>('SELECT password_enc FROM connections LIMIT 1');
    expect(row!.password_enc).not.toContain('gz_pass');
    expect(row!.password_enc.length).toBeGreaterThan(30);
  });

  it('a redação do log esconde Authorization, cookie, senha e token', async () => {
    const { default: pino } = await import('pino');
    const out: string[] = [];
    const log = pino({ redact: LOG_REDACT }, { write: (c: string) => { out.push(c); } } as never);
    log.info({ req: { headers: { authorization: 'Bearer SEGREDO-JWT', cookie: 'sid=SEGREDO-COOKIE', accept: 'json' } }, body: { password: 'SEGREDO-SENHA', token: 'SEGREDO-TOKEN' }, user: { password: 'SEGREDO-SENHA2' } }, 'x');
    const line = out.join('');
    expect(line).not.toMatch(/SEGREDO/);
    expect(line).toContain('json'); // o resto continua legível
  });
});
