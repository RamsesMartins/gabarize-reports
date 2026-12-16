import jsep from 'jsep';
import ternary from '@jsep-plugin/ternary';

jsep.plugins.register(ternary);

/**
 * Avaliador de expressões em sandbox. Não usa eval/Function: a expressão é
 * parseada para AST e interpretada com uma whitelist de operadores e funções.
 *
 * Escopo disponível: F (campos da linha), P (parâmetros), V (variáveis),
 * PAGE_NUMBER, PAGE_COUNT, ROW_NUMBER.
 */

export interface Scope {
  F: Record<string, unknown>;
  P: Record<string, unknown>;
  V: Record<string, unknown>;
  PAGE_NUMBER?: number;
  PAGE_COUNT?: number;
  ROW_NUMBER?: number;
}

export class ExpressionError extends Error {
  constructor(message: string, public readonly source: string) {
    super(`${message} em "${source}"`);
    this.name = 'ExpressionError';
  }
}

const ROOTS = new Set(['F', 'P', 'V', 'PAGE_NUMBER', 'PAGE_COUNT', 'ROW_NUMBER']);
const FORBIDDEN_PROPS = new Set(['__proto__', 'constructor', 'prototype']);

// ---------- funções de formatação / utilitárias ----------

function toDate(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === 'number') return new Date(v);
  return null;
}

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

export const FUNCTIONS: Record<string, (...args: any[]) => unknown> = {
  fmtNumber: (v, decimals = 2) =>
    v == null || v === ''
      ? ''
      : new Intl.NumberFormat('pt-BR', {
          minimumFractionDigits: Number(decimals),
          maximumFractionDigits: Number(decimals),
        }).format(Number(v)),
  fmtCurrency: (v, currency = 'BRL') =>
    v == null || v === ''
      ? ''
      : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: String(currency) }).format(
          Number(v),
        ),
  fmtDate: (v, pattern = 'dd/MM/yyyy') => {
    const d = toDate(v);
    if (!d) return '';
    return String(pattern)
      .replace(/yyyy/g, String(d.getFullYear()))
      .replace(/MM/g, pad(d.getMonth() + 1))
      .replace(/dd/g, pad(d.getDate()))
      .replace(/HH/g, pad(d.getHours()))
      .replace(/mm/g, pad(d.getMinutes()))
      .replace(/ss/g, pad(d.getSeconds()));
  },
  upper: (v) => (v == null ? '' : String(v).toUpperCase()),
  lower: (v) => (v == null ? '' : String(v).toLowerCase()),
  trim: (v) => (v == null ? '' : String(v).trim()),
  substr: (v, start, len) => (v == null ? '' : String(v).substr(Number(start), len == null ? undefined : Number(len))),
  len: (v) => (v == null ? 0 : String(v).length),
  coalesce: (...args) => args.find((a) => a != null && a !== ''),
  round: (v, d = 0) => {
    const f = 10 ** Number(d);
    return Math.round(Number(v) * f) / f;
  },
  abs: (v) => Math.abs(Number(v)),
  now: () => new Date(),
};

// ---------- interpretador ----------

type Node = jsep.Expression & Record<string, any>;

function evalNode(node: Node, scope: Scope, src: string): unknown {
  switch (node.type) {
    case 'Literal':
      return node.value;
    case 'Identifier': {
      const name = node.name as string;
      if (name === 'undefined') return undefined;
      if (!ROOTS.has(name)) throw new ExpressionError(`identificador desconhecido "${name}"`, src);
      return (scope as unknown as Record<string, unknown>)[name];
    }
    case 'MemberExpression': {
      const obj = evalNode(node.object, scope, src);
      const prop = node.computed
        ? evalNode(node.property, scope, src)
        : (node.property as Node).name;
      const key = String(prop);
      if (FORBIDDEN_PROPS.has(key)) throw new ExpressionError(`acesso proibido a "${key}"`, src);
      if (obj == null) return undefined;
      if (typeof obj === 'string' && key === 'length') return obj.length;
      if (typeof obj !== 'object') return undefined;
      return Object.prototype.hasOwnProperty.call(obj, key)
        ? (obj as Record<string, unknown>)[key]
        : undefined;
    }
    case 'UnaryExpression': {
      const v = evalNode(node.argument, scope, src) as any;
      switch (node.operator) {
        case '!': return !v;
        case '-': return -v;
        case '+': return +v;
        default: throw new ExpressionError(`operador "${node.operator}" não permitido`, src);
      }
    }
    case 'BinaryExpression':
    case 'LogicalExpression': {
      const op = node.operator as string;
      if (op === '&&') return evalNode(node.left, scope, src) && evalNode(node.right, scope, src);
      if (op === '||') return evalNode(node.left, scope, src) || evalNode(node.right, scope, src);
      const l = evalNode(node.left, scope, src) as any;
      const r = evalNode(node.right, scope, src) as any;
      switch (op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return l / r;
        case '%': return l % r;
        case '==': return l == r; // eslint-disable-line eqeqeq
        case '!=': return l != r; // eslint-disable-line eqeqeq
        case '===': return l === r;
        case '!==': return l !== r;
        case '<': return l < r;
        case '>': return l > r;
        case '<=': return l <= r;
        case '>=': return l >= r;
        default: throw new ExpressionError(`operador "${op}" não permitido`, src);
      }
    }
    case 'ConditionalExpression':
      return evalNode(node.test, scope, src)
        ? evalNode(node.consequent, scope, src)
        : evalNode(node.alternate, scope, src);
    case 'CallExpression': {
      const callee = node.callee as Node;
      if (callee.type !== 'Identifier' || !Object.prototype.hasOwnProperty.call(FUNCTIONS, callee.name as string)) {
        throw new ExpressionError('função não permitida', src);
      }
      const args = (node.arguments as Node[]).map((a) => evalNode(a, scope, src));
      return FUNCTIONS[callee.name as string]!(...args);
    }
    case 'ArrayExpression':
      return (node.elements as Node[]).map((e) => evalNode(e, scope, src));
    default:
      throw new ExpressionError(`construção "${node.type}" não suportada`, src);
  }
}

export type CompiledExpression = (scope: Scope) => unknown;

const cache = new Map<string, CompiledExpression>();

/** Faz o parse uma vez (erros de sintaxe são lançados aqui) e devolve o avaliador. */
export function compileExpression(source: string): CompiledExpression {
  const hit = cache.get(source);
  if (hit) return hit;
  let ast: Node;
  try {
    ast = jsep(source) as Node;
  } catch (e) {
    throw new ExpressionError(`sintaxe inválida (${(e as Error).message})`, source);
  }
  const fn: CompiledExpression = (scope) => evalNode(ast, scope, source);
  cache.set(source, fn);
  return fn;
}

// ---------- interpolação de texto "Olá {{ F.nome }}" ----------

export interface TextSegment {
  literal?: string;
  expr?: CompiledExpression;
}

const INTERP = /\{\{([\s\S]+?)\}\}/g;

export function parseInterpolation(text: string): TextSegment[] {
  const out: TextSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(INTERP)) {
    if (m.index! > last) out.push({ literal: text.slice(last, m.index) });
    out.push({ expr: compileExpression(m[1]!.trim()) });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ literal: text.slice(last) });
  return out;
}

export function stringify(v: unknown): string {
  if (v == null) return '';
  if (v instanceof Date) return FUNCTIONS.fmtDate!(v) as string;
  return String(v);
}

/** Avalia a interpolação. `raw` é o valor tipado quando o texto é uma única expressão. */
export function evalInterpolation(
  segments: TextSegment[],
  scope: Scope,
): { text: string; raw: unknown } {
  if (segments.length === 1 && segments[0]!.expr) {
    const raw = segments[0]!.expr(scope);
    return { text: stringify(raw), raw };
  }
  const text = segments.map((s) => (s.expr ? stringify(s.expr(scope)) : s.literal)).join('');
  return { text, raw: text };
}
