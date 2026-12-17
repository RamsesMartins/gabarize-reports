import { DatasourceError } from './errors';
import { scanSql, type Segment } from './sql-scanner';
import type { Dialect } from './types';

const FORBIDDEN = new RegExp(
  '\\b(' + [
    // escrita e DDL
    'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'DROP', 'ALTER', 'CREATE', 'TRUNCATE', 'GRANT', 'REVOKE',
    'EXEC', 'EXECUTE', 'CALL', 'INTO', 'COPY', 'OUTFILE', 'DUMPFILE', 'SHUTDOWN',
    // origens externas / procedimentos de sistema (SQL Server, Oracle)
    'OPENROWSET', 'OPENQUERY', 'OPENDATASOURCE', 'DBMS_\\w+', 'UTL_\\w+', 'XP_\\w+', 'SP_\\w+',
    // arquivos, rede e administração do servidor (PostgreSQL)
    'PG_READ_\\w+', 'PG_LS_\\w+', 'PG_STAT_FILE', 'LO_IMPORT', 'LO_EXPORT', 'LO_PUT', 'LO_CREAT', 'LO_UNLINK',
    'DBLINK\\w*', 'PG_TERMINATE_BACKEND', 'PG_CANCEL_BACKEND', 'PG_RELOAD_CONF', 'PG_ROTATE_LOGFILE', 'SET_CONFIG',
    // arquivos, execução e travas (MySQL)
    'LOAD_FILE', 'SYS_EXEC', 'SYS_EVAL', 'BENCHMARK', 'GET_LOCK',
  ].join('|') + ')\\b',
  'i',
);

/**
 * Defesa em profundidade: aceita apenas uma instrução SELECT/WITH, sem comandos de escrita.
 * NÃO substitui o usuário de banco somente leitura, que é a proteção real.
 * Retorna os segmentos sem comentários e sem `;` final.
 */
export function guardSql(sql: string, dialect: Dialect): Segment[] {
  // comentário vira espaço (evita colar tokens: SELECT/**/1) e nunca chega ao banco
  const segments = scanSql(sql, dialect).map((s): Segment => (s.kind === 'comment' ? { kind: 'code', text: ' ' } : s));

  // remove ';' e espaços finais (descartando trechos de código que ficam vazios)
  while (segments.length && segments[segments.length - 1]!.kind === 'code') {
    const last = segments[segments.length - 1]!;
    last.text = last.text.replace(/[;\s]+$/, '');
    if (last.text !== '') break;
    segments.pop();
  }

  const code = segments.filter((s) => s.kind === 'code').map((s) => s.text).join(' ');
  if (!/^\s*\(*\s*(SELECT|WITH)\b/i.test(code)) {
    throw new DatasourceError('FORBIDDEN_SQL', 'Somente consultas SELECT/WITH são permitidas');
  }
  if (code.includes(';')) {
    throw new DatasourceError('FORBIDDEN_SQL', 'Múltiplas instruções não são permitidas');
  }
  const bad = FORBIDDEN.exec(code);
  if (bad) {
    throw new DatasourceError('FORBIDDEN_SQL', `Palavra não permitida na consulta: ${bad[1]!.toUpperCase()}`);
  }
  return segments;
}
