import { DatasourceError } from './errors';
import { scanSql, type Segment } from './sql-scanner';
import type { Dialect } from './types';

const FORBIDDEN =
  /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|EXEC|EXECUTE|CALL|INTO|COPY|OUTFILE|DUMPFILE|OPENROWSET|OPENQUERY|OPENDATASOURCE|SHUTDOWN|DBMS_\w+|UTL_\w+|XP_\w+|SP_\w+)\b/i;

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
