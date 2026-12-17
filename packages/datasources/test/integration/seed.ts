import mssql from 'mssql';
import mysql from 'mysql2/promise';
import oracledb from 'oracledb';
import pg from 'pg';
import type { ConnectionConfig } from '../../src';
import { sampleRows } from './dialects';

const chunks = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const lit = (r: ReturnType<typeof sampleRows>[number]) => `(${r.id}, '${r.regiao}', '${r.produto}', ${r.valor}, '${r.dt}')`;

/** Cria e popula gz_sales com credenciais de administrador (a suíte lê com o connector). */
export async function seed(cfg: ConnectionConfig): Promise<void> {
  const rows = sampleRows();
  switch (cfg.dialect) {
    case 'postgres': {
      const c = new pg.Client({ host: cfg.host, port: cfg.port, database: cfg.database, user: cfg.user, password: cfg.password });
      await c.connect();
      await c.query('DROP TABLE IF EXISTS gz_sales');
      await c.query('CREATE TABLE gz_sales (id int PRIMARY KEY, regiao varchar(30), produto varchar(60), valor numeric(12,2), dt date)');
      for (const ch of chunks(rows, 500)) await c.query(`INSERT INTO gz_sales VALUES ${ch.map(lit).join(',')}`);
      await c.end();
      break;
    }
    case 'mysql': {
      const c = await mysql.createConnection({ host: cfg.host, port: cfg.port, database: cfg.database, user: cfg.user, password: cfg.password });
      await c.query('DROP TABLE IF EXISTS gz_sales');
      await c.query('CREATE TABLE gz_sales (id int PRIMARY KEY, regiao varchar(30), produto varchar(60), valor decimal(12,2), dt date)');
      for (const ch of chunks(rows, 500)) await c.query(`INSERT INTO gz_sales VALUES ${ch.map(lit).join(',')}`);
      await c.end();
      break;
    }
    case 'mssql': {
      const pool = await new mssql.ConnectionPool({ server: cfg.host, port: cfg.port, database: cfg.database, user: cfg.user, password: cfg.password, options: { encrypt: true, trustServerCertificate: true } }).connect();
      await pool.request().query("IF OBJECT_ID('gz_sales') IS NOT NULL DROP TABLE gz_sales");
      await pool.request().query('CREATE TABLE gz_sales (id int PRIMARY KEY, regiao varchar(30), produto varchar(60), valor decimal(12,2), dt date)');
      for (const ch of chunks(rows, 500)) await pool.request().query(`INSERT INTO gz_sales VALUES ${ch.map(lit).join(',')}`);
      await pool.close();
      break;
    }
    case 'oracle': {
      const c = await oracledb.getConnection({ user: cfg.user, password: cfg.password, connectString: `${cfg.host}:${cfg.port}/${cfg.database}` });
      await c.execute("BEGIN EXECUTE IMMEDIATE 'DROP TABLE gz_sales'; EXCEPTION WHEN OTHERS THEN NULL; END;");
      await c.execute('CREATE TABLE gz_sales (id NUMBER(10) PRIMARY KEY, regiao VARCHAR2(30), produto VARCHAR2(60), valor NUMBER(12,2), dt DATE)');
      await c.executeMany(
        "INSERT INTO gz_sales VALUES (:1, :2, :3, :4, TO_DATE(:5, 'YYYY-MM-DD'))",
        rows.map((r) => [r.id, r.regiao, r.produto, r.valor, r.dt]),
        { autoCommit: true },
      );
      await c.close();
      break;
    }
  }
}
