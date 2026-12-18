import { resolveStyle } from './bands';
import { compileExpression, type Scope } from './expression';
import type { TextMeasurer } from './measure';
import type { BandInstance, Item } from './model';
import type { CrosstabElement, Template } from './schema';

export interface CrosstabData {
  columns: string[];
  rows: { label: string; cells: (number | null)[]; total: number | null }[];
  totals: { cells: (number | null)[]; total: number | null };
}

interface Acc { sum: number; count: number; min: number; max: number }
const label = (v: unknown): string => (v == null || v === '' ? '(vazio)' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
const add = (a: Acc | undefined, v: number): Acc =>
  a ? { sum: a.sum + v, count: a.count + 1, min: Math.min(a.min, v), max: Math.max(a.max, v) } : { sum: v, count: 1, min: v, max: v };

/** Agrega as linhas em linhas × colunas (com totais por linha, por coluna e geral). */
export class CrosstabCollector {
  private row: ReturnType<typeof compileExpression>;
  private col: ReturnType<typeof compileExpression>;
  private val?: ReturnType<typeof compileExpression>;
  private cells = new Map<string, Acc>();
  private rowTot = new Map<string, Acc>();
  private colTot = new Map<string, Acc>();
  private grand?: Acc;
  private rowOrder: string[] = [];
  private colOrder: string[] = [];

  constructor(private el: CrosstabElement) {
    this.row = compileExpression(el.rowField);
    this.col = compileExpression(el.columnField);
    if (el.value) this.val = compileExpression(el.value);
  }

  add(scope: Scope): void {
    const r = label(this.row(scope)), c = label(this.col(scope));
    let v = 1;
    if (this.val) {
      const raw = this.val(scope);
      if (raw == null || raw === '') return;
      v = Number(raw);
      if (!Number.isFinite(v)) return;
    }
    if (!this.rowTot.has(r)) this.rowOrder.push(r);
    if (!this.colTot.has(c)) this.colOrder.push(c);
    const k = `${r}\u0000${c}`;
    this.cells.set(k, add(this.cells.get(k), v));
    this.rowTot.set(r, add(this.rowTot.get(r), v));
    this.colTot.set(c, add(this.colTot.get(c), v));
    this.grand = add(this.grand, v);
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

  result(): CrosstabData {
    let cols = this.colOrder;
    if (cols.length > this.el.columnLimit) {
      const byTotal = [...cols].sort((a, b) => (this.colTot.get(b)!.sum - this.colTot.get(a)!.sum));
      const keep = new Set(byTotal.slice(0, this.el.columnLimit));
      cols = cols.filter((c) => keep.has(c));
    }
    let rows = this.rowOrder;
    if (this.el.sortRows !== 'none') {
      const t = (r: string) => this.rowTot.get(r)!.sum;
      rows = [...rows].sort((a, b) => (this.el.sortRows === 'desc' ? t(b) - t(a) : t(a) - t(b)));
    }
    rows = rows.slice(0, this.el.rowLimit);
    const cell = (r: string, c: string) => this.pick(this.cells.get(`${r}\u0000${c}`));
    return {
      columns: cols,
      rows: rows.map((r) => ({ label: r, cells: cols.map((c) => cell(r, c)), total: this.pick(this.rowTot.get(r)) })),
      totals: { cells: cols.map((c) => this.pick(this.colTot.get(c))), total: this.pick(this.grand) },
    };
  }
}

const fitText = (s: string, width: number, fontSize: number, bold: boolean, m: TextMeasurer) => {
  const font = { fontSize, bold, italic: false };
  if (m.widthOf(s, font) <= width) return s;
  let t = s;
  while (t.length > 1 && m.widthOf(`${t}…`, font) > width) t = t.slice(0, -1);
  return `${t}…`;
};

/** Transforma a tabela cruzada em bandas comuns: cabeçalho, uma por linha e totais (pagina como qualquer detalhe). */
export function crosstabBands(template: Template, el: CrosstabElement, data: CrosstabData, measurer: TextMeasurer): BandInstance[] {
  const ncols = data.columns.length + (el.showTotals ? 1 : 0);
  const labelW = Math.min(el.width * 0.45, Math.max(60, el.rowLabelWidth ?? el.width * 0.28));
  const colW = ncols ? (el.width - labelW) / ncols : 0;
  const rowH = el.rowHeight;
  const fs = el.fontSize;
  const border = '#e5e7eb';

  const make = (cells: { text: string; num?: number | null; bold?: boolean; align: 'left' | 'right'; bg?: string; color?: string }[], kind: 'header' | 'row' | 'total'): BandInstance => {
    const items: Item[] = [];
    cells.forEach((c, i) => {
      const x = el.x + (i === 0 ? 0 : labelW + (i - 1) * colW);
      const w = i === 0 ? labelW : colW;
      const style = resolveStyle(template, undefined, {
        fontSize: fs, bold: !!c.bold, align: c.align, valign: 'middle', padding: 3, background: c.bg,
        color: c.color ?? '#111827', borderColor: border, borderWidth: kind === 'header' ? 0 : 0.4,
      });
      const isNum = typeof c.num === 'number';
      const text = isNum ? new Intl.NumberFormat('pt-BR', { minimumFractionDigits: el.decimals, maximumFractionDigits: el.decimals }).format(c.num!) : c.text;
      items.push({
        kind: 'text', x, y: 0, width: w, height: rowH, lines: [fitText(text, w - 6, fs, !!c.bold, measurer)],
        raw: isNum ? c.num : c.text, format: isNum ? 'number' : undefined, decimals: isNum ? el.decimals : undefined, style,
      });
    });
    return { kind: 'summary', height: rowH, items };
  };

  const head = (t: string, i: number) => ({ text: t, bold: true, align: (i === 0 ? 'left' : 'right') as 'left' | 'right', bg: '#1f2937', color: '#ffffff' });
  const out: BandInstance[] = [];
  out.push(make([head(el.rowLabel ?? '', 0), ...data.columns.map((c, i) => head(c, i + 1)), ...(el.showTotals ? [head('Total', ncols)] : [])], 'header'));
  data.rows.forEach((r, ri) => {
    const bg = ri % 2 ? '#f9fafb' : undefined;
    out.push(make([
      { text: r.label, align: 'left', bg },
      ...r.cells.map((v) => ({ text: '', num: v, align: 'right' as const, bg })),
      ...(el.showTotals ? [{ text: '', num: r.total, align: 'right' as const, bold: true, bg: bg ?? '#f3f4f6' }] : []),
    ], 'row'));
  });
  if (el.showTotals) {
    const bg = '#e5e7eb';
    out.push(make([
      { text: 'Total', bold: true, align: 'left', bg },
      ...data.totals.cells.map((v) => ({ text: '', num: v, align: 'right' as const, bold: true, bg })),
      { text: '', num: data.totals.total, align: 'right', bold: true, bg },
    ], 'total'));
  }
  return out;
}
