import { DatasourceManager } from '@gabarize/datasources';
import { loadConfig } from './config';
import { Db } from './db';
import { startBoss, startMaintenance, startWorker } from './execution/queue';
import { migrate } from './migrate';

/** Processo worker dedicado: escale rodando várias réplicas (o limite por conexão vale para todas somadas). */
const config = loadConfig();
const db = new Db(config.databaseUrl, config.schema);
await migrate(db, config.schema);

const manager = new DatasourceManager({ maxConcurrent: config.defaultMaxConcurrent });
const boss = await startBoss(config);
await startWorker({ config, db, manager }, boss);
const stopMaintenance = startMaintenance(db, config);
console.log(`Worker ativo (concorrência ${config.workerConcurrency})`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    stopMaintenance();
    await boss.stop({ graceful: true, timeout: 60_000 }); // termina as execuções em andamento
    await manager.closeAll();
    await db.close();
    process.exit(0);
  });
}
