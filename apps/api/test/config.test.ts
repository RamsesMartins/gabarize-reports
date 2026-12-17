import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bootstrapAdmin } from '../src/bootstrap';
import { loadConfig } from '../src/config';

const base = { DATABASE_URL: 'postgres://x', GZ_SECRET_KEY: randomBytes(32).toString('base64'), GZ_JWT_SECRET: 'x'.repeat(40) };

describe('administrador inicial (config)', () => {
  it('e-mail sem senha: respeita o e-mail e gera a senha', () => {
    expect(loadConfig({ ...base, GZ_ADMIN_EMAIL: 'ti@empresa.com', GZ_ADMIN_PASSWORD: '' }).bootstrapAdmin).toEqual({ email: 'ti@empresa.com', password: undefined });
  });
  it('e-mail e senha: usa os dois', () => {
    expect(loadConfig({ ...base, GZ_ADMIN_EMAIL: 'ti@empresa.com', GZ_ADMIN_PASSWORD: 'abc' }).bootstrapAdmin).toEqual({ email: 'ti@empresa.com', password: 'abc' });
  });
  it('nenhum dos dois: tudo gerado/padrão', () => {
    expect(loadConfig(base).bootstrapAdmin).toBeUndefined();
  });
  it('só a senha: e-mail padrão', () => {
    expect(loadConfig({ ...base, GZ_ADMIN_PASSWORD: 'abc' }).bootstrapAdmin).toEqual({ email: 'admin@gabarize.local', password: 'abc' });
  });
  it('parâmetros inválidos são recusados com mensagem clara', () => {
    expect(() => loadConfig({ ...base, GZ_SECRET_KEY: 'curta' })).toThrow(/32 bytes/);
    expect(() => loadConfig({ ...base, GZ_JWT_SECRET: 'curto' })).toThrow(/32 caracteres/);
    expect(() => loadConfig({ ...base, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });
});

describe('bootstrapAdmin', () => {
  const fakeDb = (n: number) => {
    const inserted: unknown[][] = [];
    return { inserted, one: async () => ({ n: String(n) }), query: async (_s: string, p: unknown[]) => { inserted.push(p); } } as never;
  };
  it('e-mail configurado + senha gerada', async () => {
    const db = fakeDb(0);
    const r = await bootstrapAdmin(db, loadConfig({ ...base, GZ_ADMIN_EMAIL: 'ti@empresa.com' }));
    expect(r?.email).toBe('ti@empresa.com');
    expect(r?.generatedPassword).toMatch(/^[\w-]{16}$/);
  });
  it('senha definida pelo operador não é devolvida (não vai para o log)', async () => {
    const r = await bootstrapAdmin(fakeDb(0), loadConfig({ ...base, GZ_ADMIN_EMAIL: 'ti@empresa.com', GZ_ADMIN_PASSWORD: 'minha-senha' }));
    expect(r).toEqual({ email: 'ti@empresa.com', generatedPassword: undefined });
  });
  it('não cria nada se já existem usuários', async () => {
    expect(await bootstrapAdmin(fakeDb(3), loadConfig(base))).toBeUndefined();
  });
});
