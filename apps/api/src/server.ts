import { DatasourceManager } from '@gabarize/datasources';
import { buildApp } from './app';
import { bootstrapAdmin } from './bootstrap';
import { loadConfig } from './config';
import { Db } from './db';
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
const app = await buildApp(config, db, manager);
await app.listen({ port: config.port, host: config.host });
console.log(`Gabarize Reports API em http://${config.host}:${config.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}
