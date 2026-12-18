import fastifyJwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { DatasourceError, DatasourceManager } from '@gabarize/datasources';
import { ParameterError } from '@gabarize/engine';
import type { PgBoss } from 'pg-boss';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import type { Config } from './config';
import type { Db } from './db';
import { forbidden, HttpError, mapPgError } from './http';
import { STATUS_FOR_CODE } from './execution/runner';
import { authRoutes } from './routes/auth';
import { connectionRoutes } from './routes/connections';
import { datasetRoutes } from './routes/datasets';
import { executionRoutes } from './routes/execution';
import { scheduleRoutes } from './routes/schedules';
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
  interface FastifyInstance {
    /** Todas as rotas registradas (para o teste que garante que nenhuma ficou sem autenticação). */
    routeTable: { method: string; url: string }[];
  }
}

export interface Deps {
  config: Config;
  db: Db;
  manager: DatasourceManager;
  boss: PgBoss;
  /** Registra operações sensíveis para auditoria. */
  audit: (req: FastifyRequest | undefined, action: string, entity: string, entityId?: string, detail?: unknown) => Promise<void>;
  /** `[autenticação, papel]` como preHandler. Sem papéis = qualquer usuário autenticado. */
  guard: (...roles: Role[]) => ((req: FastifyRequest, reply: FastifyReply) => Promise<void>)[];
}

const DATASOURCE_STATUS = STATUS_FOR_CODE;

/** Campos que nunca vão para o log: o log pode parar em ferramentas de terceiros. */
export const LOG_REDACT = ['req.headers.authorization', 'req.headers.cookie', 'headers.authorization', 'headers.cookie', '*.password', '*.token'];

const CSP_APP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
  "connect-src 'self'", "frame-src 'self' blob:", "object-src 'self' blob:", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');
// arquivo HTML gerado (contém dados do banco): se alguém o abrir direto, nada executa e nada sai para a rede
const CSP_GENERATED = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox; frame-ancestors 'none'";

function registerSecurityHeaders(app: FastifyInstance) {
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (req.protocol === 'https') reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    const isApi = req.url.startsWith('/api/');
    const type = String(reply.getHeader('content-type') ?? '');
    if (type.startsWith('text/html')) reply.header('Content-Security-Policy', isApi ? CSP_GENERATED : CSP_APP);
    if (isApi) reply.header('Cache-Control', 'no-store'); // respostas da API têm dados do usuário
    return payload;
  });
}

export async function buildApp(config: Config, db: Db, manager: DatasourceManager, boss: PgBoss): Promise<FastifyInstance> {
  const app = Fastify({
    // nunca registra o token: o log pode ir parar em ferramentas de terceiros
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel, redact: LOG_REDACT },
    trustProxy: config.trustProxy,
    bodyLimit: 5 * 1024 * 1024,
  });
  registerSecurityHeaders(app);
  const routeTable: { method: string; url: string }[] = [];
  app.addHook('onRoute', (r) => { for (const m of [r.method].flat()) if (m !== 'HEAD') routeTable.push({ method: m, url: r.url }); });
  app.decorate('routeTable', routeTable);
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
  const notFound = (reply: FastifyReply) => reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Rota não encontrada' } });
  app.setNotFoundHandler((_req, reply) => notFound(reply));

  // Interface (build do apps/web): arquivos estáticos + fallback para o index.html (rotas do React Router)
  if (config.webDir) {
    const root = resolve(config.webDir);
    if (!existsSync(resolve(root, 'index.html'))) throw new Error(`GZ_WEB_DIR sem index.html: ${root}`);
    await app.register(fastifyStatic, {
      root, wildcard: false, index: ['index.html'], cacheControl: false,
      // index.html sempre revalidado; arquivos em /assets têm hash no nome (o Vite gera), então podem ficar em cache
      setHeaders: (res, path) => {
        res.header('cache-control', path.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.get('/*', (req, reply) => {
      if (req.url.startsWith('/api/')) return notFound(reply);
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    });
  }

  const deps: Deps = { config, db, manager, boss, audit, guard };
  app.get('/api/health', { logLevel: 'warn' }, async () => ({ status: 'ok' })); // sem ruído no log
  await app.register(async (api) => {
    authRoutes(api, deps);
    userRoutes(api, deps);
    connectionRoutes(api, deps);
    datasetRoutes(api, deps);
    reportRoutes(api, deps);
    executionRoutes(api, deps);
    scheduleRoutes(api, deps);
  }, { prefix: '/api' });

  app.addHook('onClose', async () => {
    await manager.closeAll();
  });
  return app;
}
