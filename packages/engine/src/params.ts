import type { Template } from './schema';

export class ParameterError extends Error {
  constructor(public readonly issues: { name: string; message: string }[]) {
    super(`Parâmetros inválidos: ${issues.map((i) => `${i.name} (${i.message})`).join('; ')}`);
    this.name = 'ParameterError';
  }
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
    if (v === undefined || v === null || v === '') v = p.default;
    if (v === undefined || v === null || v === '') {
      if (p.required) issues.push({ name: p.name, message: 'obrigatório' });
      out[p.name] = null;
      continue;
    }
    switch (p.type) {
      case 'number': {
        const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
        if (!Number.isFinite(n)) issues.push({ name: p.name, message: 'número inválido' });
        out[p.name] = n;
        break;
      }
      case 'boolean':
        out[p.name] = v === true || v === 'true' || v === '1' || v === 1;
        break;
      case 'date': {
        const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
        if (!/^\d{4}-\d{2}-\d{2}/.test(s) || Number.isNaN(new Date(s).getTime())) {
          issues.push({ name: p.name, message: 'data inválida (use AAAA-MM-DD)' });
        }
        out[p.name] = s.slice(0, 10);
        break;
      }
      default:
        out[p.name] = String(v);
    }
    if (p.options && !p.options.some((o) => String(o.value) === String(out[p.name]))) {
      issues.push({ name: p.name, message: 'valor fora das opções permitidas' });
    }
  }
  if (issues.length) throw new ParameterError(issues);
  return out;
}
