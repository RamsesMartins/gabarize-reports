import { evaluateBand } from './bands';
import { ChartCollector } from './chart';
import { CrosstabCollector, crosstabBands } from './crosstab';
import { compileExpression, type Scope } from './expression';
import type { TextMeasurer } from './measure';
import type { BandInstance } from './model';
import type { Template, Variable } from './schema';

export type Row = Record<string, unknown>;

export class RowLimitError extends Error {
  constructor(public readonly limit: number) {
    super(`O relatório excedeu o limite de ${limit} linhas`);
    this.name = 'RowLimitError';
  }
}

interface Acc {
  sum: number;
  count: number;
  min: unknown;
  max: unknown;
  first: unknown;
  hasFirst: boolean;
}

const emptyAcc = (): Acc => ({ sum: 0, count: 0, min: undefined, max: undefined, first: undefined, hasFirst: false });

/** Acumuladores de variáveis (soma, contagem, média...) com reset por relatório ou grupo. */
export class VariableState {
  private acc = new Map<string, Acc>();
  constructor(private defs: Variable[]) {
    for (const d of defs) this.acc.set(d.name, emptyAcc());
  }

  resetGroup(group: string): void {
    for (const d of this.defs) {
      if (d.resetType === 'group' && d.resetGroup === group) this.acc.set(d.name, emptyAcc());
    }
  }

  update(scope: Scope): void {
    for (const d of this.defs) {
      const a = this.acc.get(d.name)!;
      const v = d.expression ? compileExpression(d.expression)(scope) : 1;
      if (v == null) continue;
      a.count++;
      if (typeof v === 'number' || (d.calculation !== 'min' && d.calculation !== 'max' && d.calculation !== 'first')) {
        const n = Number(v);
        if (Number.isFinite(n)) a.sum += n;
      }
      if (!a.hasFirst) {
        a.first = v;
        a.hasFirst = true;
      }
      if (a.min === undefined || (v as any) < (a.min as any)) a.min = v;
      if (a.max === undefined || (v as any) > (a.max as any)) a.max = v;
    }
  }

  values(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const d of this.defs) {
      const a = this.acc.get(d.name)!;
      switch (d.calculation) {
        case 'sum': out[d.name] = a.sum; break;
        case 'count': out[d.name] = a.count; break;
        case 'avg': out[d.name] = a.count ? a.sum / a.count : null; break;
        case 'min': out[d.name] = a.min ?? null; break;
        case 'max': out[d.name] = a.max ?? null; break;
        case 'first': out[d.name] = a.first ?? null; break;
      }
    }
    return out;
  }
}

const keyOf = (v: unknown) => (v instanceof Date ? v.getTime() : v);

export interface BandsResult {
  bands: BandInstance[];
  rowCount: number;
  /** Valores finais das variáveis (usados em header/footer de página). */
  variables: Record<string, unknown>;
}

/** Estágio 1: percorre as linhas e produz as instâncias de banda (sem paginar). */
export async function buildBands(
  template: Template,
  rows: Iterable<Row> | AsyncIterable<Row>,
  params: Record<string, unknown>,
  measurer: TextMeasurer,
  maxRows = 100_000,
): Promise<BandsResult> {
  const { groups, bands: defs } = template;
  const vars = new VariableState(template.variables);
  const out: BandInstance[] = [];
  const scopeFor = (F: Row, rowNumber: number): Scope => ({ F, P: params, V: vars.values(), ROW_NUMBER: rowNumber });

  // gráficos (título/resumo): acumulam enquanto as linhas passam e recebem os dados no fim
  const charts = new Map<unknown, ChartCollector>();
  for (const band of [defs.title, defs.summary]) {
    for (const el of band?.elements ?? []) if (el.type === 'chart') charts.set(el, new ChartCollector(el));
  }
  const clones = new WeakMap<object, object>(); // cópia deslocada → elemento original (chave dos gráficos)
  const crosstabs = (defs.summary?.elements ?? []).flatMap((el) => (el.type === 'crosstab' ? [{ el, c: new CrosstabCollector(el) }] : []));
  const groupExprs = groups.map((g) => compileExpression(g.expression));
  let prevRow: Row | undefined;
  let prevKeys: unknown[] = [];
  let rowCount = 0;

  if (defs.title) out.push(evaluateBand(template, defs.title, 'title', scopeFor({}, 0), measurer));

  const closeGroups = (from: number, row: Row) => {
    for (let i = groups.length - 1; i >= from; i--) {
      const g = groups[i]!;
      if (g.footer) out.push(evaluateBand(template, g.footer, 'groupFooter', scopeFor(row, rowCount), measurer, g.name));
      vars.resetGroup(g.name);
    }
  };

  for await (const row of rows) {
    if (rowCount >= maxRows) throw new RowLimitError(maxRows);
    rowCount++;

    const keys = groupExprs.map((e) => keyOf(e(scopeFor(row, rowCount))));
    let change = -1;
    if (!prevRow) change = groups.length ? 0 : -1;
    else {
      change = keys.findIndex((k, i) => !Object.is(k, prevKeys[i]));
    }

    if (prevRow && change >= 0) closeGroups(change, prevRow);
    if (change >= 0) {
      for (let i = change; i < groups.length; i++) {
        const g = groups[i]!;
        if (g.header) out.push(evaluateBand(template, g.header, 'groupHeader', scopeFor(row, rowCount), measurer, g.name));
      }
    }

    vars.update(scopeFor(row, rowCount));
    if (crosstabs.length) { const sc = scopeFor(row, rowCount); for (const x of crosstabs) x.c.add(sc); }
    if (charts.size) { const sc = scopeFor(row, rowCount); for (const c of charts.values()) c.add(sc); }
    if (defs.detail) out.push(evaluateBand(template, defs.detail, 'detail', scopeFor(row, rowCount), measurer));

    prevRow = row;
    prevKeys = keys;
  }

  if (rowCount === 0) {
    if (defs.noData) out.push(evaluateBand(template, defs.noData, 'noData', scopeFor({}, 0), measurer));
  } else {
    closeGroups(0, prevRow!);
    if (defs.summary) {
      // tabelas cruzadas viram várias bandas (uma por linha); o que está acima delas (y menor) sai antes, o resto depois
      const sc = scopeFor(prevRow!, rowCount);
      let rest = defs.summary.elements.filter((e) => e.type !== 'crosstab');
      let offset = 0;
      const seg = (els: typeof rest, height: number) =>
        out.push(evaluateBand(template, { height, elements: els.map((e) => { const c = { ...e, y: e.y - offset }; clones.set(c, e); return c; }) }, 'summary', sc, measurer));
      for (const x of [...crosstabs].sort((p, q) => p.el.y - q.el.y)) {
        const before = rest.filter((e) => e.y < x.el.y);
        rest = rest.filter((e) => e.y >= x.el.y);
        if (before.length) seg(before, x.el.y - offset);
        out.push(...crosstabBands(template, x.el, x.c.result(), measurer));
        offset = x.el.y;
      }
      if (!crosstabs.length) seg(rest, defs.summary.height);
      else if (rest.length) seg(rest, Math.max(0, defs.summary.height - offset));
    }
  }

  for (const b of out) {
    for (const it of b.items) {
      if (it.kind !== 'chart') continue;
      const src = (it as unknown as { source: object }).source;
      const c = charts.get(clones.get(src) ?? src);
      if (c) it.data = c.result();
    }
  }
  return { bands: out, rowCount, variables: vars.values() };
}
