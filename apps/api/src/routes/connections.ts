import type { ConnectionConfig } from '@gabarize/datasources';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import type { Deps } from '../app';
import { decryptSecret, encryptSecret } from '../crypto';
import { HttpError, idParams, notFound, parse } from '../http';

const Body = z.object({
  name: z.string().min(1).max(100),
  dialect: z.enum(['postgres', 'mysql', 'mssql', 'oracle']),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).nullish(),
  database: z.string().min(1),
  username: z.string().min(1),
  password: z.string().min(1),
  ssl: z.boolean().default(false),
  trustServerCertificate: z.boolean().default(false),
  poolMax: z.number().int().min(1).max(100).default(10),
  maxConcurrent: z.number().int().min(1).max(100).default(10),
});

/** Nunca expõe a senha. */
const view = (r: any) => ({
  id: r.id, name: r.name, dialect: r.dialect, host: r.host, port: r.port, database: r.database,
  username: r.username, hasPassword: true, ssl: r.ssl, trustServerCertificate: r.trust_cert,
  poolMax: r.pool_max, maxConcurrent: r.max_concurrent, createdAt: r.created_at, updatedAt: r.updated_at,
});

export function toConnectionConfig(row: any, config: Config): ConnectionConfig {
  return {
    dialect: row.dialect, host: row.host, port: row.port ?? undefined, database: row.database,
    user: row.username, password: decryptSecret(row.password_enc, config.secretKey),
    ssl: row.ssl, trustServerCertificate: row.trust_cert, poolMax: row.pool_max, maxConcurrent: row.max_concurrent,
  };
}

export function connectionRoutes(app: FastifyInstance, { db, config, manager, guard, audit }: Deps) {
  const designers = { preHandler: guard('admin', 'designer') };
  const load = async (id: string) => {
    const row = await db.one('SELECT * FROM connections WHERE id = $1', [id]);
    if (!row) throw notFound('Conexão');
    return row;
  };

  app.get('/connections', designers, async () =>
    (await db.query('SELECT * FROM connections ORDER BY name')).map(view),
  );

  app.get('/connections/:id', designers, async (req) => view(await load(parse(idParams, req.params).id)));

  app.post('/connections', designers, async (req, reply) => {
    const b = parse(Body, req.body);
    const row = await db.one(
      `INSERT INTO connections (name, dialect, host, port, database, username, password_enc, ssl, trust_cert, pool_max, max_concurrent, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [b.name, b.dialect, b.host, b.port ?? null, b.database, b.username, encryptSecret(b.password, config.secretKey),
       b.ssl, b.trustServerCertificate, b.poolMax, b.maxConcurrent, req.auth.id],
    );
    await audit(req, 'create', 'connection', row.id, { name: b.name, dialect: b.dialect, host: b.host });
    return reply.status(201).send(view(row));
  });

  app.put('/connections/:id', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    const cur = await load(id);
    // senha omitida = manter a atual
    const b = parse(Body.extend({ password: z.string().min(1).optional() }), req.body);
    const passwordEnc = b.password ? encryptSecret(b.password, config.secretKey) : cur.password_enc;
    const row = await db.one(
      `UPDATE connections SET name=$2, dialect=$3, host=$4, port=$5, database=$6, username=$7, password_enc=$8,
              ssl=$9, trust_cert=$10, pool_max=$11, max_concurrent=$12, updated_at=now() WHERE id=$1 RETURNING *`,
      [id, b.name, b.dialect, b.host, b.port ?? null, b.database, b.username, passwordEnc, b.ssl, b.trustServerCertificate, b.poolMax, b.maxConcurrent],
    );
    await manager.invalidate(id);
    await audit(req, 'update', 'connection', id, { name: b.name, passwordChanged: !!b.password });
    return view(row);
  });

  app.delete('/connections/:id', designers, async (req, reply) => {
    const { id } = parse(idParams, req.params);
    await load(id);
    // versões de relatório guardam a conexão dentro do JSON (sem chave estrangeira): checa aqui
    const used = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM report_versions WHERE source->>'connectionId' = $1`, [id]);
    if (used!.n > 0) throw new HttpError(409, 'IN_USE', `Esta conexão é usada pela consulta de ${used!.n} versão(ões) de relatório e não pode ser excluída`);
    await db.query('DELETE FROM connections WHERE id = $1', [id]); // 409 se houver datasets
    await manager.invalidate(id);
    await audit(req, 'delete', 'connection', id);
    return reply.status(204).send();
  });

  app.post('/connections/:id/test', designers, async (req) =>
    manager.test(parse(idParams, req.params).id, toConnectionConfig(await load(parse(idParams, req.params).id), config)),
  );

  app.get('/connections/:id/schema', designers, async (req) => {
    const { id } = parse(idParams, req.params);
    return manager.introspect(id, toConnectionConfig(await load(id), config));
  });
}
