import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, hashPassword, verifyPassword } from '../src/crypto';
import { loadConfig } from '../src/config';

describe('criptografia de segredos', () => {
  const key = randomBytes(32);

  it('cifra e decifra; cada cifra é diferente (IV aleatório)', () => {
    const a = encryptSecret('s3nha-do-banco', key);
    const b = encryptSecret('s3nha-do-banco', key);
    expect(a).not.toBe(b);
    expect(a).not.toContain('s3nha');
    expect(decryptSecret(a, key)).toBe('s3nha-do-banco');
  });

  it('chave errada ou dado adulterado falham (GCM autentica)', () => {
    const enc = encryptSecret('x', key);
    expect(() => decryptSecret(enc, randomBytes(32))).toThrow();
    const parts = enc.split('.');
    parts[3] = Buffer.from('adulterado').toString('base64url');
    expect(() => decryptSecret(parts.join('.'), key)).toThrow();
  });
});

describe('senhas', () => {
  it('hash com sal e verificação', async () => {
    const h = await hashPassword('minha-senha');
    expect(h).not.toContain('minha-senha');
    expect(await hashPassword('minha-senha')).not.toBe(h);
    expect(await verifyPassword('minha-senha', h)).toBe(true);
    expect(await verifyPassword('outra', h)).toBe(false);
    expect(await verifyPassword('x', 'lixo')).toBe(false);
  });
});

describe('loadConfig', () => {
  const base = { DATABASE_URL: 'postgres://x', GZ_SECRET_KEY: randomBytes(32).toString('base64'), GZ_JWT_SECRET: 'a'.repeat(32) };
  it('valida chaves obrigatórias', () => {
    expect(loadConfig(base).port).toBe(3000);
    expect(() => loadConfig({ ...base, GZ_SECRET_KEY: 'curta' })).toThrow(/32 bytes/);
    expect(() => loadConfig({ ...base, GZ_JWT_SECRET: 'curto' })).toThrow(/32 caracteres/);
    expect(() => loadConfig({ ...base, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });
});
