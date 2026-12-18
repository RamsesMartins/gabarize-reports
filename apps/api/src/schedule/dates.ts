/** Datas relativas para parâmetros de agendamento: "@hoje", "@inicio_mes_anterior", "@hoje-7"... */

export const RELATIVE_DATES: Record<string, string> = {
  '@hoje': 'Hoje',
  '@ontem': 'Ontem',
  '@amanha': 'Amanhã',
  '@inicio_semana': 'Início da semana (segunda)',
  '@inicio_mes': 'Início do mês',
  '@fim_mes': 'Fim do mês',
  '@inicio_mes_anterior': 'Início do mês anterior',
  '@fim_mes_anterior': 'Fim do mês anterior',
  '@inicio_ano': 'Início do ano',
};
const OFFSET = /^@hoje([+-])(\d{1,4})$/;

export const isRelativeDate = (v: unknown): v is string => typeof v === 'string' && (v in RELATIVE_DATES || OFFSET.test(v));

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, day: number) => new Date(Date.UTC(y, m, day));

/** "Hoje" no fuso informado (o servidor pode estar em UTC). */
export function todayIn(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Converte o token em AAAA-MM-DD. Devolve `null` se não for um token válido. */
export function resolveRelativeDate(token: string, timezone: string, now = new Date()): string | null {
  const [y, m, d] = todayIn(timezone, now).split('-').map(Number) as [number, number, number];
  const today = utc(y, m - 1, d);
  const shift = (days: number) => iso(new Date(today.getTime() + days * 86_400_000));
  const off = OFFSET.exec(token);
  if (off) return shift((off[1] === '-' ? -1 : 1) * Number(off[2]));
  switch (token) {
    case '@hoje': return iso(today);
    case '@ontem': return shift(-1);
    case '@amanha': return shift(1);
    case '@inicio_semana': return shift(-((today.getUTCDay() + 6) % 7));
    case '@inicio_mes': return iso(utc(y, m - 1, 1));
    case '@fim_mes': return iso(utc(y, m, 0));
    case '@inicio_mes_anterior': return iso(utc(y, m - 2, 1));
    case '@fim_mes_anterior': return iso(utc(y, m - 1, 0));
    case '@inicio_ano': return iso(utc(y, 0, 1));
    default: return null;
  }
}

export class RelativeDateError extends Error {}

/**
 * Troca os tokens pelos valores do dia do disparo. Só vale para parâmetros de data;
 * texto começando com "@" em outro tipo de parâmetro é um valor comum.
 */
export function resolveScheduleParams(
  defs: { name: string; type: string }[], params: Record<string, unknown>, timezone: string, now = new Date(),
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...params };
  for (const def of defs) {
    if (def.type !== 'date' || !(def.name in out)) continue;
    const one = (v: unknown) => {
      if (typeof v !== 'string' || !v.startsWith('@')) return v;
      const r = resolveRelativeDate(v, timezone, now);
      if (!r) throw new RelativeDateError(`${def.name}: data relativa desconhecida “${v}”`);
      return r;
    };
    const v = out[def.name];
    out[def.name] = Array.isArray(v) ? v.map(one) : one(v);
  }
  return out;
}
