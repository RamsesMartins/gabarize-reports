import { PgBoss } from 'pg-boss';
import type { Config } from '../config';
import type { Db } from '../db';
import { runExecution, type RunnerDeps } from './runner';
import { deliverScheduled } from '../schedule/scheduler';

export const QUEUE = 'execute-report';
const MAX_TIER = 100;
/** `tier` de cada job = limite de execuções simultâneas da conexão (1..100). */
const TIERS = Object.fromEntries(Array.from({ length: MAX_TIER }, (_, i) => [String(i + 1), i + 1]));

export const bossSchema = (schema: string) => `${schema.replace(/[^A-Za-z0-9_]/g, '')}_boss`;

/** Inicia o pg-boss (cria/migra o próprio schema) e a fila de relatórios. */
export async function startBoss(config: Config): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString: config.databaseUrl,
    schema: bossSchema(config.schema),
    application_name: 'gabarize-queue',
    max: 5,
  });
  boss.on('error', (e) => console.error('[pg-boss]', e));
  await boss.start();
  await boss.createQueue(QUEUE, {
    retryLimit: 0, // falha de relatório é determinística; quem decide repetir é o usuário
    expireInSeconds: Math.max(600, Math.ceil((config.queryTimeoutMs * 3) / 1000)),
    deleteAfterSeconds: 3600,
  });
  return boss;
}

export interface EnqueueInput {
  executionId: string;
  connectionId: string;
  maxConcurrent: number;
}

/** O grupo é a conexão cadastrada: o limite vale para todos os workers somados. */
export function enqueue(boss: PgBoss, i: EnqueueInput): Promise<string | null> {
  const tier = String(Math.min(MAX_TIER, Math.max(1, Math.trunc(i.maxConcurrent))));
  return boss.send(QUEUE, { executionId: i.executionId }, { group: { id: i.connectionId, tier } });
}

/** Consome a fila. O limite por conexão é aplicado na hora de buscar jobs (não bloqueia workers ociosos). */
export async function startWorker(deps: RunnerDeps, boss: PgBoss): Promise<void> {
  await boss.work<{ executionId: string }>(
    QUEUE,
    {
      localConcurrency: deps.config.workerConcurrency,
      groupConcurrency: { default: deps.config.defaultMaxConcurrent, tiers: TIERS },
      pollingIntervalSeconds: 0.5,
    },
    async (jobs) => {
      for (const job of jobs) {
        await runExecution(deps, job.data.executionId);
        // execução agendada: manda o e-mail (um erro aqui nunca derruba o worker)
        await deliverScheduled(deps, job.data.executionId).catch((e) => console.error('[entrega]', e));
      }
    },
  );
}

/** Marca como erro as execuções cujo worker sumiu (sem heartbeat) e apaga arquivos vencidos. */
export async function maintenance(db: Db, config: Config): Promise<{ reaped: number; filesDeleted: number }> {
  const reaped = await db.query(
    `UPDATE executions SET status = 'error', error_code = 'INTERRUPTED', finished_at = now(),
            error = 'Execução interrompida (o processo que a executava parou). Execute novamente.'
     WHERE status = 'running' AND heartbeat_at < now() - interval '90 seconds' RETURNING id`,
  );
  const files = await db.query(
    `DELETE FROM execution_files WHERE created_at < now() - make_interval(days => $1) RETURNING execution_id`,
    [config.fileRetentionDays],
  );
  return { reaped: reaped.length, filesDeleted: files.length };
}

/** Timers de manutenção do worker. Retorna a função que os para. */
export function startMaintenance(db: Db, config: Config, everyMs = 30_000): () => void {
  const tick = () => maintenance(db, config).catch((e) => console.error('[maintenance]', e));
  void tick();
  const timer = setInterval(tick, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
