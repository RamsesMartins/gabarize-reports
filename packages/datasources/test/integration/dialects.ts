import type { ConnectionConfig } from '../../src';

export const DIALECTS: Record<string, ConnectionConfig> = {
  postgres: { dialect: 'postgres', host: '127.0.0.1', port: 55432, database: 'gz', user: 'gz', password: 'gz_pass' },
  mysql: { dialect: 'mysql', host: '127.0.0.1', port: 53306, database: 'gz', user: 'root', password: 'gz_pass' },
  mssql: { dialect: 'mssql', host: '127.0.0.1', port: 51433, database: 'master', user: 'sa', password: 'Gz_Passw0rd!', trustServerCertificate: true },
  oracle: { dialect: 'oracle', host: '127.0.0.1', port: 51521, database: 'FREEPDB1', user: 'gz', password: 'gz_pass' },
};

const enabled = (process.env.GZ_INTEGRATION ?? '').split(',').map((s) => s.trim()).filter(Boolean);
export const ENABLED = Object.keys(DIALECTS).filter((d) => enabled.includes(d));

export const REGIOES = ['Norte', 'Sul', 'Leste', 'Oeste', 'Centro'];
export const N = 2500;
const pad = (n: number) => String(n).padStart(2, '0');
export const sampleRows = () =>
  Array.from({ length: N }, (_, k) => {
    const i = k + 1;
    return { id: i, regiao: REGIOES[i % 5]!, produto: `Produto ${i % 50}`, valor: (i % 100) + 0.5, dt: `2026-01-${pad((i % 28) + 1)}` };
  });
