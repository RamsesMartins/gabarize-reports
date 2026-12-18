import { compileExpression, type Scope } from './expression';
import type { ChartElement } from './schema';

export interface ChartData {
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
}
export type ChartSpec = Pick<ChartElement, 'chartType' | 'title' | 'showValues' | 'legend' | 'decimals'>;

export const emptyChart = (): ChartData => ({ categories: [], series: [] });

interface Acc { sum: number; count: number; min: number; max: number }
const label = (v: unknown): string => (v == null || v === '' ? '(vazio)' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));

/** Agrega as linhas do relatório em categorias × séries, conforme a configuração do gráfico. */
export class ChartCollector {
  private cat: ReturnType<typeof compileExpression>;
  private val?: ReturnType<typeof compileExpression>;
  private ser?: ReturnType<typeof compileExpression>;
  private data = new Map<string, Map<string, Acc>>();
  private seriesOrder: string[] = [];

  constructor(private el: ChartElement) {
    this.cat = compileExpression(el.category);
    if (el.value) this.val = compileExpression(el.value);
    if (el.series) this.ser = compileExpression(el.series);
  }

  add(scope: Scope): void {
    const c = label(this.cat(scope));
    const s = this.ser ? label(this.ser(scope)) : '';
    let v: number;
    if (this.val) {
      const raw = this.val(scope);
      if (raw == null || raw === '') return; // sem valor não entra (nem na contagem)
      v = Number(raw);
      if (!Number.isFinite(v)) return;
    } else v = 1;
    let row = this.data.get(c);
    if (!row) this.data.set(c, (row = new Map()));
    let a = row.get(s);
    if (!a) {
      row.set(s, (a = { sum: 0, count: 0, min: v, max: v }));
      if (!this.seriesOrder.includes(s)) this.seriesOrder.push(s);
    }
    a.sum += v; a.count++; a.min = Math.min(a.min, v); a.max = Math.max(a.max, v);
  }

  private pick(a: Acc | undefined): number | null {
    if (!a) return null;
    switch (this.el.aggregate) {
      case 'count': return a.count;
      case 'avg': return a.sum / a.count;
      case 'min': return a.min;
      case 'max': return a.max;
      default: return a.sum;
    }
  }

  result(): ChartData {
    const names = this.seriesOrder.length ? this.seriesOrder : [''];
    let cats = [...this.data.keys()].map((c) => {
      const row = this.data.get(c)!;
      const values = names.map((n) => this.pick(row.get(n)));
      return { c, values, total: values.reduce<number>((t, x) => t + (x ?? 0), 0) };
    });
    if (this.el.sort !== 'none') cats.sort((a, b) => (this.el.sort === 'desc' ? b.total - a.total : a.total - b.total));
    if (cats.length > this.el.limit) {
      const keep = cats.slice(0, this.el.limit - 1), rest = cats.slice(this.el.limit - 1);
      // soma/contagem podem ser agrupadas em "Outros"; média/mín/máx não fazem sentido somadas
      if (this.el.aggregate === 'sum' || this.el.aggregate === 'count') {
        const values = names.map((_, i) => rest.reduce<number | null>((t, r) => (r.values[i] == null ? t : (t ?? 0) + r.values[i]!), null));
        cats = [...keep, { c: 'Outros', values, total: 0 }];
      } else cats = cats.slice(0, this.el.limit);
    }
    const defaultName = { sum: 'Soma', count: 'Contagem', avg: 'Média', min: 'Mínimo', max: 'Máximo' }[this.el.aggregate];
    return {
      categories: cats.map((x) => x.c),
      series: names.map((n, i) => ({ name: n || defaultName, values: cats.map((x) => x.values[i] ?? null) })),
    };
  }
}

// ------------------------------------------------------------------ geometria

export type Prim =
  | { t: 'rect'; x: number; y: number; w: number; h: number; fill: string }
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; stroke: string; sw: number }
  | { t: 'poly'; pts: [number, number][]; stroke: string; sw: number }
  | { t: 'circle'; cx: number; cy: number; r: number; fill: string }
  | { t: 'path'; d: string; fill: string }
  | { t: 'text'; x: number; y: number; s: string; size: number; anchor: 'start' | 'middle' | 'end'; bold?: boolean; color: string };

export const PALETTE = ['#2f6fed', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#06b6d4', '#f97316', '#84cc16', '#ec4899', '#64748b'];
const INK = '#374151', MUTED = '#6b7280', GRID = '#e5e7eb';
const textW = (s: string, size: number) => s.length * size * 0.53;
const fit = (s: string, width: number, size: number) => {
  if (textW(s, size) <= width) return s;
  const n = Math.max(1, Math.floor(width / (size * 0.53)) - 1);
  return n <= 1 ? s.slice(0, 1) : `${s.slice(0, n)}…`;
};
const compact = (n: number) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const full = (n: number, d: number) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);

/** Palavras iniciais comuns a todas as categorias ("Gabarize Express…", "Gabarize Super…"): saem do eixo para sobrar espaço. */
export function sharedPrefix(labels: string[]): string {
  if (labels.length < 3) return '';
  const words = labels.map((l) => l.split(' '));
  let n = 0;
  while (words.every((w) => w.length > n + 1 && w[n] === words[0]![n])) n++;
  return n ? `${words[0]!.slice(0, n).join(' ')} ` : '';
}

/** Eixo "bonito": limites e passo em números redondos. */
function niceScale(min: number, max: number, ticks = 4): { lo: number; hi: number; step: number } {
  if (min === max) { max = min + 1; }
  const raw = (max - min) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
  return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step };
}

/** Desenha o gráfico como primitivas em coordenadas locais (0..width, 0..height). */
export function layoutChart(spec: ChartSpec, data: ChartData, width: number, height: number): Prim[] {
  const out: Prim[] = [];
  const S = 7.5; // fonte dos rótulos
  let top = 4;
  if (spec.title) { out.push({ t: 'text', x: width / 2, y: 10, s: fit(spec.title, width - 8, 10), size: 10, anchor: 'middle', bold: true, color: INK }); top = 22; }
  const hasData = data.categories.length > 0 && data.series.some((s) => s.values.some((v) => v != null));
  if (!hasData) { out.push({ t: 'text', x: width / 2, y: height / 2 + 4, s: 'Sem dados', size: 9, anchor: 'middle', color: MUTED }); return out; }
  const color = (i: number) => PALETTE[i % PALETTE.length]!;
  const multi = data.series.length > 1;

  // ---------------------------------------------------------------- pizza
  if (spec.chartType === 'pie') {
    const vals = data.series[0]!.values.map((v) => Math.max(0, v ?? 0));
    const total = vals.reduce((a, b) => a + b, 0);
    if (total <= 0) { out.push({ t: 'text', x: width / 2, y: height / 2, s: 'Sem dados', size: 9, anchor: 'middle', color: MUTED }); return out; }
    const legendW = spec.legend ? Math.min(width * 0.45, 150) : 0;
    const r = Math.max(10, Math.min((width - legendW - 16) / 2, (height - top - 8) / 2));
    const cx = 8 + r, cy = top + (height - top) / 2;
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      if (v <= 0) return;
      const a1 = a0 + (v / total) * Math.PI * 2;
      if (v / total > 0.9999) out.push({ t: 'circle', cx, cy, r, fill: color(i) });
      else {
        const p = (a: number) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
        out.push({ t: 'path', d: `M ${cx} ${cy} L ${p(a0)} A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)} Z`, fill: color(i) });
        if (v / total >= 0.06) {
          const am = (a0 + a1) / 2;
          out.push({ t: 'text', x: cx + r * 0.62 * Math.cos(am), y: cy + r * 0.62 * Math.sin(am) + 3, s: `${Math.round((v / total) * 100)}%`, size: S, anchor: 'middle', bold: true, color: '#fff' });
        }
      }
      a0 = a1;
    });
    if (spec.legend) {
      const lx = width - legendW, rowH = 11;
      const shown = Math.min(data.categories.length, Math.floor((height - top - 4) / rowH));
      for (let i = 0; i < shown; i++) {
        const y = top + 4 + i * rowH;
        out.push({ t: 'rect', x: lx, y: y - 4, w: 7, h: 7, fill: color(i) });
        out.push({ t: 'text', x: lx + 11, y, s: fit(`${data.categories[i]} (${full(vals[i]!, spec.decimals)})`, legendW - 12, S), size: S, anchor: 'start', color: INK });
      }
    }
    return out;
  }

  // ------------------------------------------------- legenda (barras/linhas)
  let bottomLegend = 0;
  if (spec.legend && multi) {
    bottomLegend = 14;
    let x = 8;
    data.series.forEach((s, i) => {
      const w = textW(s.name, S) + 20;
      if (x + w > width) return;
      out.push({ t: 'rect', x, y: height - 11, w: 7, h: 7, fill: color(i) });
      out.push({ t: 'text', x: x + 10, y: height - 7, s: s.name, size: S, anchor: 'start', color: INK });
      x += w;
    });
  }

  const all = data.series.flatMap((s) => s.values.filter((v): v is number => v != null));
  const { lo, hi, step } = niceScale(Math.min(0, ...all), Math.max(0, ...all));
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 1000; v += step) ticks.push(Number(v.toPrecision(12)));
  const n = data.categories.length;
  const pre = sharedPrefix(data.categories);
  const axisLabel = (c: string) => (pre ? c.slice(pre.length) : c);

  // ---------------------------------------------------------- barras horizontais
  if (spec.chartType === 'hbar') {
    const labW = Math.min(width * 0.3, Math.max(...data.categories.map((c) => textW(axisLabel(c), S))) + 6);
    const px = 6 + labW, pw = width - px - 14, py = top, ph = height - top - bottomLegend - 14;
    const X = (v: number) => px + ((v - lo) / (hi - lo)) * pw;
    ticks.forEach((t) => {
      out.push({ t: 'line', x1: X(t), y1: py, x2: X(t), y2: py + ph, stroke: GRID, sw: 0.5 });
      out.push({ t: 'text', x: X(t), y: py + ph + 9, s: compact(t), size: S, anchor: 'middle', color: MUTED });
    });
    const slot = ph / n, bw = Math.min(18, (slot * 0.72) / data.series.length);
    data.categories.forEach((c, i) => {
      out.push({ t: 'text', x: px - 4, y: py + slot * i + slot / 2 + 3, s: fit(axisLabel(c), labW, S), size: S, anchor: 'end', color: INK });
      data.series.forEach((s, k) => {
        const v = s.values[i];
        if (v == null) return;
        const y = py + slot * i + (slot - bw * data.series.length) / 2 + bw * k;
        out.push({ t: 'rect', x: Math.min(X(0), X(v)), y, w: Math.max(0.5, Math.abs(X(v) - X(0))), h: bw - 1, fill: color(k) });
        if (spec.showValues) out.push({ t: 'text', x: (v >= 0 ? X(v) + 3 : X(v) - 3), y: y + bw / 2 + 2, s: full(v, spec.decimals), size: S, anchor: v >= 0 ? 'start' : 'end', color: INK });
      });
    });
    out.push({ t: 'line', x1: X(0), y1: py, x2: X(0), y2: py + ph, stroke: MUTED, sw: 0.7 });
    return out;
  }

  // ------------------------------------------------------------ barras e linhas
  const axisW = Math.max(...ticks.map((t) => textW(compact(t), S))) + 8;
  const px = axisW + 4, pw = width - px - 10;
  const labelRoom = 14, py = top + (spec.showValues ? 8 : 2), ph = height - py - bottomLegend - labelRoom;
  const Y = (v: number) => py + ph - ((v - lo) / (hi - lo)) * ph;
  ticks.forEach((t) => {
    out.push({ t: 'line', x1: px, y1: Y(t), x2: px + pw, y2: Y(t), stroke: GRID, sw: 0.5 });
    out.push({ t: 'text', x: px - 4, y: Y(t) + 2.5, s: compact(t), size: S, anchor: 'end', color: MUTED });
  });
  const slot = pw / n;
  const every = Math.max(1, Math.ceil(textW('MMMMM', S) / slot)); // pula rótulos quando não cabem
  data.categories.forEach((c, i) => {
    if (i % every === 0) out.push({ t: 'text', x: px + slot * i + slot / 2, y: py + ph + 10, s: fit(axisLabel(c), slot * every - 2, S), size: S, anchor: 'middle', color: INK });
  });
  if (spec.chartType === 'line') {
    data.series.forEach((s, k) => {
      const pts: [number, number][] = [];
      s.values.forEach((v, i) => { if (v != null) pts.push([px + slot * i + slot / 2, Y(v)]); });
      if (pts.length > 1) out.push({ t: 'poly', pts, stroke: color(k), sw: 1.6 });
      pts.forEach(([x, y]) => out.push({ t: 'circle', cx: x, cy: y, r: 2.2, fill: color(k) }));
      if (spec.showValues) s.values.forEach((v, i) => { if (v != null) out.push({ t: 'text', x: px + slot * i + slot / 2, y: Y(v) - 5, s: full(v, spec.decimals), size: S, anchor: 'middle', color: INK }); });
    });
  } else {
    const bw = Math.min(28, (slot * 0.74) / data.series.length);
    data.series.forEach((s, k) => s.values.forEach((v, i) => {
      if (v == null) return;
      const x = px + slot * i + (slot - bw * data.series.length) / 2 + bw * k;
      out.push({ t: 'rect', x, y: Math.min(Y(0), Y(v)), w: bw - 1, h: Math.max(0.5, Math.abs(Y(v) - Y(0))), fill: color(k) });
      if (spec.showValues) out.push({ t: 'text', x: x + (bw - 1) / 2, y: v >= 0 ? Y(v) - 3 : Y(v) + 9, s: full(v, spec.decimals), size: S, anchor: 'middle', color: INK });
    }));
  }
  out.push({ t: 'line', x1: px, y1: Y(0), x2: px + pw, y2: Y(0), stroke: MUTED, sw: 0.7 });
  return out;
}
