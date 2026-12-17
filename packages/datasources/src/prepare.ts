import { DatasourceError } from './errors';
import { guardSql } from './guard';
import { scanSql } from './sql-scanner';
import type { Dialect, FieldType, PreparedQuery } from './types';

const PLACEHOLDER = /\$P\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** 'AAAA-MM-DD' → Date à meia-noite local (o mesmo fuso que os drivers usam ao enviar). */
function toDriverValue(v: unknown, type?: FieldType): unknown {
  if (type === 'date' && typeof v === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  return v;
}

/** Lista os parâmetros `$P{x}` usados na consulta (para o designer). */
export function extractParamNames(sql: string, dialect: Dialect): string[] {
  const names = new Set<string>();
  for (const s of scanSql(sql, dialect)) {
    if (s.kind !== 'code') continue;
    for (const m of s.text.matchAll(PLACEHOLDER)) names.add(m[1]!);
  }
  return [...names];
}

/**
 * Valida o SQL (somente leitura) e troca `$P{nome}` pelo bind nativo do dialeto.
 * Os valores NUNCA são concatenados no SQL.
 */
export function prepareQuery(
  sql: string,
  dialect: Dialect,
  params: Record<string, unknown> = {},
  types: Record<string, FieldType> = {},
): PreparedQuery {
  const segments = guardSql(sql, dialect);
  const positional: unknown[] = [];
  const named: Record<string, unknown> = {};
  const pgIndex = new Map<string, number>();

  const value = (name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) {
      throw new DatasourceError('MISSING_PARAM', `Parâmetro "${name}" não informado`);
    }
    const v = params[name];
    return toDriverValue(v === undefined ? null : v, types[name]);
  };

  const out = segments
    .map((s) => {
      if (s.kind !== 'code') return s.text;
      return s.text.replace(PLACEHOLDER, (_m, name: string) => {
        const v = value(name);
        switch (dialect) {
          case 'postgres': {
            let idx = pgIndex.get(name);
            if (!idx) {
              positional.push(v);
              idx = positional.length;
              pgIndex.set(name, idx);
            }
            return `$${idx}`;
          }
          case 'mysql':
            positional.push(v);
            return '?';
          case 'mssql':
            named[`p_${name}`] = v;
            return `@p_${name}`;
          case 'oracle':
            named[`p_${name}`] = v;
            return `:p_${name}`;
        }
      });
    })
    .join('');

  return { sql: out, positional, named };
}
