import { loadConfig } from './config';
import { Db } from './db';
import { migrate } from './migrate';

const config = loadConfig();
const db = new Db(config.databaseUrl, config.schema);
console.log((await migrate(db, config.schema)).map((m) => `aplicada: ${m}`).join('\n') || 'Nada a aplicar');
await db.close();
