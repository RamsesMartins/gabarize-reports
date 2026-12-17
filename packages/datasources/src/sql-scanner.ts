import type { Dialect } from './types';

export interface Segment {
  kind: 'code' | 'string' | 'identifier' | 'comment';
  text: string;
}

const isIdent = (c: string | undefined) => !!c && /[A-Za-z0-9_$]/.test(c);

/**
 * Separa o SQL em código, literais, identificadores entre aspas e comentários, para que
 * placeholders e palavras proibidas só sejam procurados em código de verdade.
 */
export function scanSql(sql: string, dialect: Dialect): Segment[] {
  const out: Segment[] = [];
  const n = sql.length;
  let buf = '';
  let i = 0;

  const flush = () => {
    if (buf) out.push({ kind: 'code', text: buf });
    buf = '';
  };
  const push = (kind: Segment['kind'], end: number) => {
    flush();
    out.push({ kind, text: sql.slice(i, Math.min(end, n)) });
    i = Math.min(end, n);
  };
  /** Fim de um trecho delimitado por `q`, com `qq` como escape. */
  const quotedEnd = (start: number, q: string, backslash = false): number => {
    let j = start + 1;
    while (j < n) {
      if (backslash && sql[j] === '\\') { j += 2; continue; }
      if (sql[j] === q) {
        if (sql[j + 1] === q) { j += 2; continue; }
        return j + 1;
      }
      j++;
    }
    return n;
  };

  while (i < n) {
    const c = sql[i]!;
    const d = sql[i + 1];

    if (c === '-' && d === '-') {
      const e = sql.indexOf('\n', i);
      push('comment', e < 0 ? n : e);
    } else if (c === '#' && dialect === 'mysql') {
      const e = sql.indexOf('\n', i);
      push('comment', e < 0 ? n : e);
    } else if (c === '/' && d === '*') {
      const e = sql.indexOf('*/', i + 2);
      push('comment', e < 0 ? n : e + 2);
    } else if (c === "'") {
      push('string', quotedEnd(i, "'", dialect === 'mysql'));
    } else if ((c === 'q' || c === 'Q') && d === "'" && dialect === 'oracle' && !isIdent(sql[i - 1])) {
      const open = sql[i + 2] ?? '';
      const close = ({ '[': ']', '{': '}', '(': ')', '<': '>' } as Record<string, string>)[open] ?? open;
      const e = sql.indexOf(`${close}'`, i + 3);
      push('string', e < 0 ? n : e + 2);
    } else if (c === '"') {
      push('identifier', quotedEnd(i, '"', dialect === 'mysql'));
    } else if (c === '`' && dialect === 'mysql') {
      push('identifier', quotedEnd(i, '`'));
    } else if (c === '[' && dialect === 'mssql') {
      let j = i + 1;
      while (j < n && !(sql[j] === ']' && sql[j + 1] !== ']')) j += sql[j] === ']' ? 2 : 1;
      push('identifier', j + 1);
    } else if (c === '$' && dialect === 'postgres' && !isIdent(sql[i - 1])) {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64));
      if (m) {
        const e = sql.indexOf(m[0], i + m[0].length);
        push('string', e < 0 ? n : e + m[0].length);
      } else buf += sql[i++];
    } else {
      buf += c;
      i++;
    }
  }
  flush();
  return out;
}
