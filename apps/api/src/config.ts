export interface Config {
  databaseUrl: string;
  /** Schema do Postgres de metadados (útil para isolar testes). */
  schema: string;
  /** 32 bytes (AES-256) — criptografa as senhas das conexões cadastradas. */
  secretKey: Buffer;
  jwtSecret: string;
  jwtExpiresIn: string;
  port: number;
  host: string;
  /** Limites de execução de relatório. */
  maxRows: number;
  queryTimeoutMs: number;
  /** Execuções simultâneas por conexão, quando a conexão não define. */
  defaultMaxConcurrent: number;
  bootstrapAdmin?: { email: string; password: string };
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const v = env[key];
  if (!v) throw new Error(`Variável de ambiente obrigatória ausente: ${key}`);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const secretKey = Buffer.from(required(env, 'GZ_SECRET_KEY'), 'base64');
  if (secretKey.length !== 32) {
    throw new Error('GZ_SECRET_KEY deve ser 32 bytes em base64 (gere com: openssl rand -base64 32)');
  }
  const jwtSecret = required(env, 'GZ_JWT_SECRET');
  if (jwtSecret.length < 32) throw new Error('GZ_JWT_SECRET deve ter ao menos 32 caracteres');
  return {
    databaseUrl: required(env, 'DATABASE_URL'),
    schema: env.GZ_DB_SCHEMA ?? 'public',
    secretKey,
    jwtSecret,
    jwtExpiresIn: env.GZ_JWT_EXPIRES_IN ?? '8h',
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '0.0.0.0',
    maxRows: Number(env.GZ_MAX_ROWS ?? 100_000),
    queryTimeoutMs: Number(env.GZ_QUERY_TIMEOUT_MS ?? 60_000),
    defaultMaxConcurrent: Number(env.GZ_MAX_CONCURRENT ?? 10),
    bootstrapAdmin:
      env.GZ_ADMIN_EMAIL && env.GZ_ADMIN_PASSWORD
        ? { email: env.GZ_ADMIN_EMAIL, password: env.GZ_ADMIN_PASSWORD }
        : undefined,
  };
}
