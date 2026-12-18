import type { Parameter, Template } from './schema';

export class ParameterError extends Error {
  constructor(public readonly issues: { name: string; message: string }[]) {
    super(`Parâmetros inválidos: ${issues.map((i) => `${i.name} (${i.message})`).join('; ')}`);
    this.name = 'ParameterError';
  }
}

/** Converte um valor escalar para o tipo do parâmetro. Devolve o valor ou a mensagem de erro. */
export function coerceScalar(type: Parameter['type'], v: unknown): { value: unknown } | { error: string } {
  switch (type) {
    case 'number': {
      const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
      return Number.isFinite(n) ? { value: n } : { error: 'número inválido' };
    }
    case 'boolean':
      return { value: v === true || v === 'true' || v === '1' || v === 1 };
    case 'date': {
      const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
      if (!/^\d{4}-\d{2}-\d{2}/.test(s) || Number.isNaN(new Date(s).getTime())) return { error: 'data inválida (use AAAA-MM-DD)' };
      return { value: s.slice(0, 10) };
    }
    default:
      return { value: String(v) };
  }
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** Valida e converte um parâmetro. Seleção múltipla devolve lista (aceita um valor solto como lista de um item). */
export function coerceParameter(p: Parameter, input: unknown): { value: unknown } | { error: string } {
  if (!p.multiple) return coerceScalar(p.type, input);
  const items = (Array.isArray(input) ? input : [input]).filter((x) => x !== undefined && x !== null && x !== '');
  if (items.length > 1000) return { error: 'itens demais (máximo 1000)' };
  const out: unknown[] = [];
  for (const item of items) {
    const r = coerceScalar(p.type, item);
    if ('error' in r) return r;
    out.push(r.value);
  }
  return { value: out };
}

/** Valida e converte os parâmetros recebidos (ex.: strings do formulário) para os tipos declarados. */
export function resolveParameters(
  template: Template,
  input: Record<string, unknown> = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const issues: { name: string; message: string }[] = [];

  for (const p of template.parameters) {
    let v = input[p.name];
    if (isEmpty(v)) v = p.default;
    if (isEmpty(v)) {
      if (p.required) issues.push({ name: p.name, message: 'obrigatório' });
      out[p.name] = p.multiple ? [] : null;
      continue;
    }
    const r = coerceParameter(p, v);
    if ('error' in r) {
      issues.push({ name: p.name, message: r.error });
      continue;
    }
    out[p.name] = r.value;
    const picked = Array.isArray(r.value) ? r.value : [r.value];
    if (p.options && picked.some((x) => !p.options!.some((o) => String(o.value) === String(x)))) {
      issues.push({ name: p.name, message: 'valor fora das opções permitidas' });
    }
  }
  if (issues.length) throw new ParameterError(issues);
  return out;
}
