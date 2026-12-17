import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { DUMMY_HASH, verifyPassword } from '../crypto';
import { HttpError, parse } from '../http';

export function authRoutes(app: FastifyInstance, { db, config, guard, audit }: Deps) {
  app.post(
    '/auth/login',
    { config: { rateLimit: { max: config.loginRateMax, timeWindow: '1 minute' } } },
    async (req) => {
      const { email, password } = parse(z.object({ email: z.string().email(), password: z.string().min(1) }), req.body);
      // bloqueio temporário por conta (vale também para e-mails inexistentes, para não revelar quais existem)
      const failed = await db.one<{ n: number }>(
        `SELECT count(*)::int AS n FROM audit_log WHERE action = 'login_failed' AND lower(detail->>'email') = lower($1) AND at > now() - interval '15 minutes'`,
        [email],
      );
      if (failed!.n >= config.loginLockMax) {
        throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.');
      }
      const u = await db.one('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
      const ok = await verifyPassword(password, u?.password_hash ?? DUMMY_HASH);
      if (!u || !ok || !u.active) {
        await audit(undefined, 'login_failed', 'user', undefined, { email: email.toLowerCase(), ip: req.ip });
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos');
      }
      const token = app.jwt.sign({ sub: u.id, role: u.role });
      await audit({ auth: { id: u.id } } as never, 'login', 'user', u.id);
      return { token, user: { id: u.id, email: u.email, name: u.name, role: u.role } };
    },
  );

  app.get('/auth/me', { preHandler: guard() }, async (req) => req.auth);
}
