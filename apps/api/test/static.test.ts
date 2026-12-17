import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp } from './helpers';

let t: Awaited<ReturnType<typeof startApp>>;

beforeAll(async () => {
  const parent = mkdtempSync(join(tmpdir(), 'gz-web-'));
  const dir = join(parent, 'web');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Gabarize</title><div id="root"></div>');
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  writeFileSync(join(parent, 'gz-segredo.txt'), 'fora da pasta web');
  t = await startApp({ webDir: dir });
});
afterAll(async () => t?.cleanup());

const get = (url: string) => t.app.inject({ method: 'GET', url });

describe('interface servida pela API', () => {
  it('raiz e rotas do React Router devolvem o index.html', async () => {
    for (const url of ['/', '/login', '/designer/5d00ec05-d81b-45df-aa23-53d0b1472c3c', '/reports']) {
      const r = await get(url);
      expect(r.statusCode, url).toBe(200);
      expect(r.body).toContain('<div id="root">');
      expect(r.headers['cache-control']).toContain('no-cache');
    }
  });

  it('serve arquivos estáticos com o tipo certo', async () => {
    const r = await get('/assets/app-abc123.js');
    expect(r.statusCode).toBe(200);
    expect(String(r.headers['content-type'])).toContain('javascript');
    expect(r.headers['cache-control']).toContain('immutable');
  });

  it('rota inexistente de /api continua 404 em JSON (não vira index.html)', async () => {
    const r = await get('/api/nao-existe');
    expect(r.statusCode).toBe(404);
    expect(r.json().error.code).toBe('NOT_FOUND');
    expect((await get('/api/health')).json()).toEqual({ status: 'ok' });
  });

  it('não sai da pasta da interface (path traversal)', async () => {
    for (const url of ['/../gz-segredo.txt', '/assets/../../gz-segredo.txt', '/%2e%2e/gz-segredo.txt', '/..%2fgz-segredo.txt']) {
      const r = await get(url);
      expect(r.body, url).not.toContain('fora da pasta web');
    }
  });
});
