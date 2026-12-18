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
  /** Jobs de relatório processados em paralelo por processo worker. */
  workerConcurrency: number;
  /** Roda um worker dentro do processo da API (instalações pequenas). */
  embeddedWorker: boolean;
  /** Pasta do build da interface (apps/web/dist). Se definida, a API também serve a interface. */
  webDir?: string;
  /** Tamanho máximo do arquivo gerado. */
  maxFileBytes: number;
  /** Por quantos dias o arquivo gerado fica disponível para download. */
  fileRetentionDays: number;
  /** Execuções simultâneas (na fila + rodando) por usuário. */
  maxActivePerUser: number;
  /** Intervalo do heartbeat (e da leitura de cancelamento) de uma execução em andamento. */
  heartbeatMs: number;
  /** Quanto uma execução pode esperar na fila antes de falhar. */
  queueMaxWaitMs: number;
  /** Confiar em X-Forwarded-* (atrás de proxy/balanceador): o IP do cliente passa a ser o real. */
  trustProxy: boolean;
  /** 'silent' desliga os logs. */
  logLevel: string;
  /** Tentativas de login por minuto e por IP (atrás de NAT corporativo muita gente divide o mesmo IP). */
  loginRateMax: number;
  /** Falhas de login numa mesma conta, em 15 min, até bloquear a conta temporariamente. */
  loginLockMax: number;
  /** Primeiro administrador. Sem `password`, uma senha aleatória é gerada e impressa uma vez no log. */
  bootstrapAdmin?: { email: string; password?: string };
  /** Servidor SMTP para os envios dos agendamentos. Sem ele, agendamentos podem ser criados mas não enviam. */
  smtp?: SmtpConfig;
  /** Fuso padrão dos agendamentos (IANA). */
  timezone: string;
  /** Intervalo mínimo entre disparos de um mesmo agendamento. */
  scheduleMinIntervalSec: number;
  /** De quanto em quanto tempo o agendador procura disparos vencidos. */
  scheduleTickMs: number;
  /** Tamanho máximo do anexo do e-mail (muitos servidores recusam mais que ~25 MB). */
  mailMaxBytes: number;
}

export interface SmtpConfig {
  host: string;
  port: number;
  /** TLS direto (porta 465). Com `false`, usa STARTTLS quando o servidor oferece. */
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
  /** Se informado, só estes domínios podem receber (evita mandar dados da empresa para fora). */
  allowedDomains: string[];
}

const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);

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
    workerConcurrency: Number(env.GZ_WORKER_CONCURRENCY ?? 4),
    webDir: env.GZ_WEB_DIR || undefined,
    embeddedWorker: (env.GZ_EMBEDDED_WORKER ?? 'true') !== 'false',
    maxFileBytes: Number(env.GZ_MAX_FILE_BYTES ?? 50 * 1024 * 1024),
    fileRetentionDays: Number(env.GZ_FILE_RETENTION_DAYS ?? 7),
    maxActivePerUser: Number(env.GZ_MAX_ACTIVE_PER_USER ?? 5),
    heartbeatMs: Number(env.GZ_HEARTBEAT_MS ?? 5000),
    queueMaxWaitMs: Number(env.GZ_QUEUE_MAX_WAIT_MS ?? 600_000),
    trustProxy: (env.GZ_TRUST_PROXY ?? 'false') === 'true',
    logLevel: env.GZ_LOG_LEVEL ?? 'info',
    loginRateMax: Number(env.GZ_LOGIN_RATE_MAX ?? 120),
    loginLockMax: Number(env.GZ_LOGIN_LOCK_MAX ?? 10),
    timezone: env.GZ_TIMEZONE ?? 'America/Sao_Paulo',
    scheduleMinIntervalSec: Number(env.GZ_SCHEDULE_MIN_INTERVAL_SEC ?? 300),
    scheduleTickMs: Number(env.GZ_SCHEDULE_TICK_MS ?? 20_000),
    mailMaxBytes: Number(env.GZ_MAIL_MAX_BYTES ?? 20 * 1024 * 1024),
    smtp: env.GZ_SMTP_HOST
      ? {
          host: env.GZ_SMTP_HOST,
          port: Number(env.GZ_SMTP_PORT ?? 587),
          secure: (env.GZ_SMTP_SECURE ?? 'false') === 'true',
          user: env.GZ_SMTP_USER || undefined,
          pass: env.GZ_SMTP_PASSWORD || undefined,
          from: env.GZ_SMTP_FROM || `Gabarize Reports <${env.GZ_SMTP_USER || 'relatorios@localhost'}>`,
          allowedDomains: list(env.GZ_SMTP_ALLOWED_DOMAINS),
        }
      : undefined,
    bootstrapAdmin:
      env.GZ_ADMIN_EMAIL || env.GZ_ADMIN_PASSWORD
        ? { email: env.GZ_ADMIN_EMAIL || 'admin@gabarize.local', password: env.GZ_ADMIN_PASSWORD || undefined }
        : undefined,
  };
}
