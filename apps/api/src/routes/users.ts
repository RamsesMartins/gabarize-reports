import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { hashPassword } from '../crypto';
import { HttpError, idParams, notFound, parse } from '../http';

const Role = z.enum(['admin', 'designer', 'viewer']);
const Password = z.string().min(8, 'mínimo de 8 caracteres').max(200);
const PUBLIC = 'id, email, name, role, active, created_at';

export function userRoutes(app: FastifyInstance, { db, guard, audit }: Deps) {
  app.get('/users', { preHandler: guard('admin', 'designer') }, async () =>
    db.query(`SELECT ${PUBLIC} FROM users ORDER BY name`),
  );

  app.post('/users', { preHandler: guard('admin') }, async (req, reply) => {
    const b = parse(z.object({ email: z.string().email(), name: z.string().min(1), password: Password, role: Role }), req.body);
    const u = await db.one(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING ${PUBLIC}`,
      [b.email, b.name, await hashPassword(b.password), b.role],
    );
    await audit(req, 'create', 'user', u.id, { email: b.email, role: b.role });
    return reply.status(201).send(u);
  });

  app.patch('/users/:id', { preHandler: guard('admin') }, async (req) => {
    const { id } = parse(idParams, req.params);
    const b = parse(
      z.object({ name: z.string().min(1), role: Role, active: z.boolean(), password: Password }).partial(),
      req.body,
    );
    if (id === req.auth.id && (b.active === false || (b.role && b.role !== 'admin'))) {
      throw new HttpError(409, 'SELF_LOCKOUT', 'Você não pode desativar ou rebaixar a própria conta');
    }
    const u = await db.one(
      `UPDATE users SET name = COALESCE($2, name), role = COALESCE($3, role), active = COALESCE($4, active),
              password_hash = COALESCE($5, password_hash) WHERE id = $1 RETURNING ${PUBLIC}`,
      [id, b.name ?? null, b.role ?? null, b.active ?? null, b.password ? await hashPassword(b.password) : null],
    );
    if (!u) throw notFound('Usuário');
    await audit(req, 'update', 'user', id, { ...b, password: b.password ? '***' : undefined });
    return u;
  });
}
