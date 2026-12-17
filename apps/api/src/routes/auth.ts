import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { DUMMY_HASH, verifyPassword } from '../crypto';
import { HttpError, parse } from '../http';

export function authRoutes(app: FastifyInstance, { db, guard, audit }: Deps) {
  app.post(
    '/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const { email, password } = parse(z.object({ email: z.string().email(), password: z.string().min(1) }), req.body);
      const u = await db.one('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
      const ok = await verifyPassword(password, u?.password_hash ?? DUMMY_HASH);
      if (!u || !ok || !u.active) {
        await audit(undefined, 'login_failed', 'user', undefined, { email });
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos');
      }
      const token = app.jwt.sign({ sub: u.id, role: u.role });
      await audit({ auth: { id: u.id } } as never, 'login', 'user', u.id);
      return { token, user: { id: u.id, email: u.email, name: u.name, role: u.role } };
    },
  );

  app.get('/auth/me', { preHandler: guard() }, async (req) => req.auth);
}
