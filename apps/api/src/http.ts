import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = 'Recurso') => new HttpError(404, 'NOT_FOUND', `${what} não encontrado`);
export const forbidden = (msg = 'Sem permissão para esta operação') => new HttpError(403, 'FORBIDDEN', msg);

export function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new HttpError(
      400,
      'VALIDATION',
      'Dados inválidos',
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return r.data;
}

export const uuid = z.string().uuid();
export const idParams = z.object({ id: uuid });

/** Converte violações de integridade do Postgres em erros HTTP. */
export function mapPgError(e: unknown): HttpError | undefined {
  const err = e as { code?: string; constraint?: string; detail?: string };
  if (err.code === '23505') return new HttpError(409, 'CONFLICT', 'Já existe um registro com este valor único', { constraint: err.constraint });
  // 23001 = restrict_violation (ON DELETE RESTRICT); alguns servidores reportam 23503
  if (err.code === '23503' || err.code === '23001') return new HttpError(409, 'IN_USE', 'Registro em uso por outros itens ou referência inexistente', { constraint: err.constraint });
  if (err.code === '22P02') return new HttpError(400, 'VALIDATION', 'Identificador inválido');
  return undefined;
}

export type Handler = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
