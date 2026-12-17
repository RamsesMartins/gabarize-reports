import fastifyJwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { DatasourceError, DatasourceManager } from '@gabarize/datasources';
import { ParameterError } from '@gabarize/engine';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import type { Config } from './config';
import type { Db } from './db';
import { forbidden, HttpError, mapPgError } from './http';
import { authRoutes } from './routes/auth';
import { connectionRoutes } from './routes/connections';
import { datasetRoutes } from './routes/datasets';
import { executionRoutes } from './routes/execution';
import { reportRoutes } from './routes/reports';
import { userRoutes } from './routes/users';

export type Role = 'admin' | 'designer' | 'viewer';
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthUser;
  }
}

export interface Deps {
  config: Config;
  db: Db;
  manager: DatasourceManager;
  /** Registra operações sensíveis para auditoria. */
  audit: (req: FastifyRequest | undefined, action: string, entity: string, entityId?: string, detail?: unknown) => Promise<void>;
  /** `[autenticação, papel]` como preHandler. Sem papéis = qualquer usuário autenticado. */
  guard: (...roles: Role[]) => ((req: FastifyRequest, reply: FastifyReply) => Promise<void>)[];
}

const DATASOURCE_STATUS: Record<string, number> = {
  FORBIDDEN_SQL: 422, MISSING_PARAM: 400, TIMEOUT: 504, ROW_LIMIT: 422, CONNECTION: 502, QUEUE_TIMEOUT: 503, QUERY: 422,
};

export async function buildApp(config: Config, db: Db, manager: DatasourceManager): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 5 * 1024 * 1024 });
  await app.register(fastifyJwt, { secret: config.jwtSecret, sign: { expiresIn: config.jwtExpiresIn } });
  await app.register(rateLimit, { global: false });

  app.decorateRequest('auth', undefined as unknown as AuthUser);

  const authenticate = async (req: FastifyRequest) => {
    try {
      await req.jwtVerify();
    } catch {
      throw new HttpError(401, 'UNAUTHENTICATED', 'Autenticação necessária');
    }
    const id = (req.user as { sub?: string }).sub;
    // consulta a cada requisição: desativar um usuário vale imediatamente
    const u = await db.one<AuthUser & { active: boolean }>('SELECT id, email, name, role, active FROM users WHERE id = $1', [id]);
    if (!u?.active) throw new HttpError(401, 'UNAUTHENTICATED', 'Usuário inativo ou inexistente');
    req.auth = { id: u.id, email: u.email, name: u.name, role: u.role };
  };

  const guard: Deps['guard'] = (...roles) => [
    authenticate,
    async (req) => {
      if (roles.length && !roles.includes(req.auth.role)) throw forbidden();
    },
  ];

  const audit: Deps['audit'] = async (req, action, entity, entityId, detail) => {
    await db.query('INSERT INTO audit_log (user_id, action, entity, entity_id, detail) VALUES ($1, $2, $3, $4, $5)', [
      req?.auth?.id ?? null, action, entity, entityId ?? null, detail === undefined ? null : JSON.stringify(detail),
    ]);
  };

  app.setErrorHandler((err: unknown, _req, reply) => {
    const send = (status: number, code: string, message: string, details?: unknown) =>
      reply.status(status).send({ error: { code, message, details } });

    if (err instanceof HttpError) return send(err.status, err.code, err.message, err.details);
    if (err instanceof ZodError) return send(400, 'VALIDATION', 'Dados inválidos', err.issues);
    if (err instanceof ParameterError) return send(400, 'INVALID_PARAMETERS', err.message, err.issues);
    if (err instanceof DatasourceError) return send(DATASOURCE_STATUS[err.code] ?? 500, err.code, err.message);
    const pgErr = mapPgError(err);
    if (pgErr) return send(pgErr.status, pgErr.code, pgErr.message, pgErr.details);
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return send(status, 'BAD_REQUEST', (err as Error).message);
    console.error(err);
    return send(500, 'INTERNAL', 'Erro interno');
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Rota não encontrada' } }));

  const deps: Deps = { config, db, manager, audit, guard };
  app.get('/api/health', async () => ({ status: 'ok' }));
  await app.register(async (api) => {
    authRoutes(api, deps);
    userRoutes(api, deps);
    connectionRoutes(api, deps);
    datasetRoutes(api, deps);
    reportRoutes(api, deps);
    executionRoutes(api, deps);
  }, { prefix: '/api' });

  app.addHook('onClose', async () => {
    await manager.closeAll();
  });
  return app;
}
