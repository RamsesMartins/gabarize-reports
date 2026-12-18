import { DatasourceManager } from '@gabarize/datasources';
import { buildApp } from './app';
import { bootstrapAdmin } from './bootstrap';
import { loadConfig } from './config';
import { Db } from './db';
import { startBoss, startMaintenance, startWorker } from './execution/queue';
import { startScheduler } from './schedule/scheduler';
import { migrate } from './migrate';

const config = loadConfig();
const db = new Db(config.databaseUrl, config.schema);

const applied = await migrate(db, config.schema);
if (applied.length) console.log(`Migrações aplicadas: ${applied.join(', ')}`);

const admin = await bootstrapAdmin(db, config);
if (admin) {
  console.log(`Administrador criado: ${admin.email}`);
  if (admin.generatedPassword) console.log(`Senha inicial (exibida uma única vez): ${admin.generatedPassword}`);
}

const manager = new DatasourceManager({ maxConcurrent: config.defaultMaxConcurrent });
const boss = await startBoss(config);
let stopMaintenance = () => {};
if (config.embeddedWorker) {
  await startWorker({ config, db, manager }, boss);
  const stopTimers = [startMaintenance(db, config), startScheduler({ config, db, boss })];
  stopMaintenance = () => stopTimers.forEach((stop) => stop());
  console.log(`Worker embutido ativo (concorrência ${config.workerConcurrency})`);
}

const app = await buildApp(config, db, manager, boss);
await app.listen({ port: config.port, host: config.host });
console.log(`Gabarize Reports API em http://${config.host}:${config.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    stopMaintenance();
    await app.close();
    await boss.stop({ graceful: true, timeout: 30_000 });
    await db.close();
    process.exit(0);
  });
}
