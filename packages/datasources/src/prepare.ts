import { DatasourceError } from './errors';
import { guardSql } from './guard';
import { scanSql } from './sql-scanner';
import type { Dialect, FieldType, PreparedQuery } from './types';

const PLACEHOLDER = /\$P\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
/** `$X{IN, coluna, param}`: vira `coluna IN (…)` com um bind por valor, ou `1=1` se o parâmetro estiver vazio. */
const IN_MACRO = /\$X\{\s*IN\s*,\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/gi;
const ANY_PLACEHOLDER = new RegExp(`${PLACEHOLDER.source}|${IN_MACRO.source}`, 'gi');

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
    for (const m of s.text.matchAll(IN_MACRO)) names.add(m[2]!);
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

  const raw = (name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) {
      throw new DatasourceError('MISSING_PARAM', `Parâmetro "${name}" não informado`);
    }
    return params[name];
  };

  /** Um bind para um valor (`key` distingue os itens de uma lista do mesmo parâmetro). */
  const bind = (name: string, key: string, v: unknown): string => {
    const val = toDriverValue(v === undefined ? null : v, types[name]);
    switch (dialect) {
      case 'postgres': {
        let idx = pgIndex.get(key);
        if (!idx) {
          positional.push(val);
          idx = positional.length;
          pgIndex.set(key, idx);
        }
        return `$${idx}`;
      }
      case 'mysql':
        positional.push(val);
        return '?';
      case 'mssql':
        named[`p_${key}`] = val;
        return `@p_${key}`;
      case 'oracle':
        named[`p_${key}`] = val;
        return `:p_${key}`;
    }
  };

  /** Escalar: um bind. Lista: um bind por item, separados por vírgula (lista vazia vira NULL). */
  const expand = (name: string): string => {
    const v = raw(name);
    if (!Array.isArray(v)) return bind(name, name, v);
    if (v.length === 0) return 'NULL';
    return v.map((item, i) => bind(name, `${name}__${i}`, item)).join(', ');
  };

  const out = segments
    .map((s) => {
      if (s.kind !== 'code') return s.text;
      return s.text.replace(ANY_PLACEHOLDER, (_m, pName?: string, col?: string, xName?: string) => {
        if (pName) return expand(pName);
        const v = raw(xName!);
        const list = Array.isArray(v) ? v : v == null || v === '' ? [] : [v];
        return list.length === 0 ? '1=1' : `${col} IN (${expand(xName!)})`;
      });
    })
    .join('');

  return { sql: out, positional, named };
}
