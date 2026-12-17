import { randomBytes } from 'node:crypto';
import type { Config } from './config';
import { hashPassword } from './crypto';
import type { Db } from './db';

/** Cria o primeiro administrador se ainda não houver usuários. Retorna a senha só se ela foi gerada. */
export async function bootstrapAdmin(db: Db, config: Config): Promise<{ email: string; generatedPassword?: string } | undefined> {
  const { n } = (await db.one<{ n: string }>('SELECT count(*) AS n FROM users'))!;
  if (Number(n) > 0) return undefined;
  const email = config.bootstrapAdmin?.email ?? 'admin@gabarize.local';
  const generatedPassword = config.bootstrapAdmin?.password ? undefined : randomBytes(12).toString('base64url');
  const password = config.bootstrapAdmin?.password ?? generatedPassword!;
  await db.query(`INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Administrador', $2, 'admin')`, [email, await hashPassword(password)]);
  return { email, generatedPassword };
}
