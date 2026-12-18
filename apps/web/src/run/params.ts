/** Lógica pura da execução pelo usuário: formulário de parâmetros, resumo e formatação. */

export interface ParamDef {
  name: string;
  type: 'string' | 'number' | 'date' | 'boolean';
  label?: string;
  required?: boolean;
  default?: string | number | boolean | string[] | number[] | null;
  /** Seleção múltipla: o valor é uma lista. */
  multiple?: boolean;
  /** Lista fixa de opções. */
  options?: { value: unknown; label: string }[];
  /**
   * Opções vindas do banco. Quem executa recebe só `dependsOn` (a consulta fica no servidor);
   * no designer o parâmetro traz também a `sql`.
   */
  lookup?: { sql?: string; dependsOn?: string[] };
}

/** Valor de um campo do formulário: texto, ou lista no caso de seleção múltipla. */
export type FieldValue = string | string[];
export type FormValues = Record<string, FieldValue>;

/** Nomes dos outros parâmetros dos quais a lista de opções depende. */
export function dependsOn(p: ParamDef): string[] {
  if (!p.lookup) return [];
  if (p.lookup.dependsOn) return p.lookup.dependsOn;
  const names = [...(p.lookup.sql ?? '').matchAll(/\$[PX]\{(?:[^,}]*,[^,}]*,)?\s*([A-Za-z_]\w*)\s*\}/g)].map((m) => m[1]!);
  return [...new Set(names)].filter((n) => n !== p.name);
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v == null || v === '' ? [] : [String(v)]);
export const isFilled = (v: FieldValue | undefined) => (Array.isArray(v) ? v.some((x) => x.trim() !== '') : (v ?? '').trim() !== '');

/** Rótulo para quem executa: o do relatório ou, sem ele, o nome técnico legível (`data_inicio` → "Data inicio"). */
export const labelOf = (p: ParamDef) => {
  const l = p.label?.trim();
  if (l) return l;
  const t = p.name.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Valores iniciais: o último usado (se ainda for válido para o parâmetro), senão o padrão do relatório. */
export function initialValues(defs: ParamDef[], saved: FormValues = {}): FormValues {
  const out: FormValues = {};
  for (const p of defs) {
    const s = saved[p.name];
    if (p.multiple) out[p.name] = s !== undefined && isFilled(s) ? asList(s) : asList(p.default);
    else {
      const one = Array.isArray(s) ? s[0] : s;
      out[p.name] = one !== undefined && one !== '' ? one : p.default == null || Array.isArray(p.default) ? '' : String(p.default);
    }
  }
  return out;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (s: string) => {
  if (!DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** Converte o que foi digitado nos tipos do relatório. Devolve os erros por parâmetro para mostrar ao lado do campo. */
export function buildParams(defs: ParamDef[], values: FormValues, opts: { relativeDates?: boolean } = {}): { params: Record<string, unknown>; errors: Record<string, string> } {
  const params: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  const convert = (p: ParamDef, raw: string): { v: unknown } | { err: string } => {
    if (p.type === 'number') {
      const n = Number(raw.replace(',', '.'));
      return Number.isFinite(n) ? { v: n } : { err: 'Informe um número' };
    }
    if (p.type === 'date') return isRealDate(raw) || (opts.relativeDates && raw.startsWith('@')) ? { v: raw } : { err: 'Data inválida' };
    if (p.type === 'boolean') return { v: raw === 'true' };
    return { v: raw };
  };
  for (const p of defs) {
    const given = values[p.name];
    const items = p.multiple ? asList(given).map((x) => x.trim()).filter(Boolean) : [(Array.isArray(given) ? given[0] ?? '' : given ?? '').trim()].filter(Boolean);
    if (items.length === 0) {
      if (p.required) errors[p.name] = p.multiple ? 'Escolha ao menos uma opção' : 'Obrigatório';
      continue;
    }
    const converted: unknown[] = [];
    for (const raw of items) {
      const r = convert(p, raw);
      if ('err' in r) { errors[p.name] = r.err; break; }
      converted.push(r.v);
    }
    if (errors[p.name]) continue;
    params[p.name] = p.multiple ? converted : converted[0];
  }
  // intervalos: "inicio/fim", "de/ate", "start/end" — fim antes do início é quase sempre engano
  const pairs: [string, string][] = [['inicio', 'fim'], ['data_inicio', 'data_fim'], ['de', 'ate'], ['start', 'end']];
  for (const [a, b] of pairs) {
    const da = defs.find((p) => p.name === a && p.type === 'date'), db = defs.find((p) => p.name === b && p.type === 'date');
    if (da && db && typeof params[a] === 'string' && typeof params[b] === 'string' && (params[b] as string) < (params[a] as string) && !errors[b]) {
      errors[b] = `Deve ser igual ou posterior a ${labelOf(da)}`;
    }
  }
  return { params, errors };
}

const fmtDateBR = (s: string) => (DATE.test(s) ? s.split('-').reverse().join('/') : s);

/** "inicio: 01/01/2026 · fim: 31/03/2026" — para o histórico. */
export function summarizeParams(defs: ParamDef[], params: Record<string, unknown> | null | undefined): string {
  if (!params) return '—';
  const labels = Object.fromEntries(defs.map((d) => [d.name, labelOf(d)]));
  // na ordem em que o relatório declara os filtros; os desconhecidos vão por último
  const order = new Map(defs.map((d, i) => [d.name, i]));
  const entries = Object.entries(params).sort(([a], [b]) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9));
  const parts = entries.map(([k, v]) => {
    const one = (x: unknown) => (typeof x === 'boolean' ? (x ? 'sim' : 'não') : typeof x === 'string' ? fmtDateBR(x) : String(x));
    const val = Array.isArray(v) ? (v.length > 3 ? `${v.slice(0, 3).map(one).join(', ')} +${v.length - 3}` : v.map(one).join(', ')) : one(v);
    return `${labels[k] ?? k}: ${val}`;
  });
  return parts.length ? parts.join(' · ') : 'sem parâmetros';
}

export type ExecStatus = 'queued' | 'running' | 'success' | 'error' | 'canceled';
export const isFinal = (s: ExecStatus) => s === 'success' || s === 'error' || s === 'canceled';

export const STATUS_LABEL: Record<ExecStatus, string> = {
  queued: 'Na fila', running: 'Gerando…', success: 'Concluído', error: 'Falhou', canceled: 'Cancelado',
};

export function durationText(startedAt: string | null, finishedAt: string | null, now = Date.now()): string {
  if (!startedAt) return '—';
  const ms = (finishedAt ? Date.parse(finishedAt) : now) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1).replace('.', ',')} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

export function bytesText(n: number | null | undefined): string {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1048576).toFixed(1).replace('.', ',')} MB`;
}

/** Busca por palavras (sem acentos e sem diferenciar maiúsculas) no nome e na descrição. */
export function matchesSearch(text: string, query: string): boolean {
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const hay = norm(text);
  return norm(query).split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

export const FORMAT_LABEL = { pdf: 'PDF', xlsx: 'Excel', html: 'Tela' } as const;
/** O que o arquivo baixado é (a "Tela" baixa um HTML). */
export const DOWNLOAD_LABEL = { pdf: 'PDF', xlsx: 'Excel', html: 'HTML' } as const;
export type RunFormat = keyof typeof FORMAT_LABEL;

/** Mensagens de erro de execução que o usuário comum consegue entender. */
export function friendlyError(code: string | null | undefined, message: string | null | undefined): string {
  switch (code) {
    case 'TIMEOUT': return 'A consulta demorou demais. Tente um período menor.';
    case 'ROW_LIMIT': return 'O resultado é grande demais. Tente um período menor ou mais filtros.';
    case 'CONNECTION': return 'Não foi possível acessar o banco de dados agora. Tente novamente em instantes.';
    case 'INTERRUPTED': return 'A geração foi interrompida. Execute novamente.';
    default: return message || 'Não foi possível gerar o relatório.';
  }
}
