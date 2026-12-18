/** Recorrência amigável <-> expressão cron de 5 campos (minuto hora dia-do-mês mês dia-da-semana). */

export type FreqKind = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'custom';
export interface Freq {
  kind: FreqKind;
  hour: number;
  minute: number;
  /** 0 = domingo … 6 = sábado (semanal). */
  days: number[];
  /** '1'..'28' ou 'L' (último dia). */
  dom: string;
  /** Usado quando `kind` é 'custom'. */
  raw: string;
}

export const DAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export const DEFAULT_FREQ: Freq = { kind: 'daily', hour: 8, minute: 0, days: [1], dom: '1', raw: '0 8 * * *' };

export function toCron(f: Freq): string {
  const m = `${f.minute} ${f.hour}`;
  switch (f.kind) {
    case 'daily': return `${m} * * *`;
    case 'weekdays': return `${m} * * 1-5`;
    case 'weekly': return `${m} * * ${[...new Set(f.days)].sort((a, b) => a - b).join(',') || '1'}`;
    case 'monthly': return `${m} ${f.dom} * *`;
    case 'custom': return f.raw.trim();
  }
}

const PATTERN = /^(\d{1,2}) (\d{1,2}) (\*|\d{1,2}|L) \* (\*|1-5|[0-6](?:,[0-6])*)$/;

export function parseCron(cron: string): Freq {
  const m = PATTERN.exec(cron.trim());
  const custom: Freq = { ...DEFAULT_FREQ, kind: 'custom', raw: cron.trim() };
  if (!m) return custom;
  const minute = Number(m[1]), hour = Number(m[2]), dom = m[3]!, dow = m[4]!;
  if (minute > 59 || hour > 23) return custom;
  const base = { ...DEFAULT_FREQ, minute, hour, raw: cron.trim() };
  if (dom === '*') {
    if (dow === '*') return { ...base, kind: 'daily' };
    if (dow === '1-5') return { ...base, kind: 'weekdays' };
    return { ...base, kind: 'weekly', days: dow.split(',').map(Number) };
  }
  if (dow !== '*' || (dom !== 'L' && (Number(dom) < 1 || Number(dom) > 28))) return custom;
  return { ...base, kind: 'monthly', dom };
}

const hhmm = (f: Freq) => `${String(f.hour).padStart(2, '0')}:${String(f.minute).padStart(2, '0')}`;

export function describeCron(cron: string): string {
  const f = parseCron(cron);
  switch (f.kind) {
    case 'daily': return `Todo dia, às ${hhmm(f)}`;
    case 'weekdays': return `Dias úteis (seg a sex), às ${hhmm(f)}`;
    case 'weekly': return `Toda ${f.days.map((d) => DAY_NAMES[d]).join(', ')}, às ${hhmm(f)}`.replace('Toda domingo', 'Todo domingo');
    case 'monthly': return `${f.dom === 'L' ? 'No último dia' : `No dia ${f.dom}`} de cada mês, às ${hhmm(f)}`;
    case 'custom': return `Personalizada (${f.raw})`;
  }
}
