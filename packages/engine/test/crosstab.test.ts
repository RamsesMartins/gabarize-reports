import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { CrosstabCollector, CrosstabElementSchema, generate, renderHtml, renderPdf, renderXlsx, validateTemplate } from '../src';

const ROWS = [
  { loja: 'Norte', mes: 'jan', v: 10 }, { loja: 'Norte', mes: 'fev', v: 30 }, { loja: 'Norte', mes: 'jan', v: 5 },
  { loja: 'Sul', mes: 'jan', v: 7 }, { loja: 'Leste', mes: 'fev', v: 50 },
];
const el = (over: object = {}) => CrosstabElementSchema.parse({ type: 'crosstab', x: 0, y: 0, width: 400, height: 20, rowField: 'F.loja', columnField: 'F.mes', value: 'F.v', ...over });
const collect = (over: object = {}, rows: any[] = ROWS) => {
  const c = new CrosstabCollector(el(over));
  for (const F of rows) c.add({ F, P: {}, V: {}, ROW_NUMBER: 1 });
  return c.result();
};

describe('tabela cruzada: agregação', () => {
  it('soma por linha e coluna, com totais', () => {
    expect(collect()).toEqual({
      columns: ['jan', 'fev'],
      rows: [
        { label: 'Norte', cells: [15, 30], total: 45 },
        { label: 'Sul', cells: [7, null], total: 7 },
        { label: 'Leste', cells: [null, 50], total: 50 },
      ],
      totals: { cells: [22, 80], total: 102 },
    });
  });
  it('contagem, média e ordenação das linhas', () => {
    expect(collect({ value: undefined, aggregate: 'count' }).totals.total).toBe(5);
    const avg = collect({ aggregate: 'avg' });
    expect(avg.rows[0]!.cells).toEqual([7.5, 30]);
    expect(avg.totals.total).toBeCloseTo(20.4);
    expect(collect({ sortRows: 'desc' }).rows.map((r) => r.label)).toEqual(['Leste', 'Norte', 'Sul']);
  });
  it('limites: linhas cortadas e colunas ficam as de maior total', () => {
    expect(collect({ rowLimit: 1 }).rows).toHaveLength(1);
    const d = collect({ columnLimit: 1 });
    expect(d.columns).toEqual(['fev']);
    expect(d.rows[0]!.cells).toEqual([30]);
  });
});

const TEMPLATE = (extra: object = {}, place: 'summary' | 'detail' = 'summary') => ({
  schemaVersion: 1, name: 'X', fields: [{ name: 'loja', type: 'string' }, { name: 'mes', type: 'string' }, { name: 'v', type: 'number' }],
  bands: {
    detail: { height: 14, elements: place === 'detail' ? [{ type: 'crosstab', x: 0, y: 0, width: 300, height: 20, rowField: 'F.loja', columnField: 'F.mes' }] : [{ type: 'text', x: 0, y: 0, width: 100, height: 14, text: '{{ F.loja }}' }] },
    summary: { height: 30, elements: place === 'summary' ? [{ type: 'crosstab', x: 0, y: 0, width: 400, height: 20, rowField: 'F.loja', columnField: 'F.mes', value: 'F.v', rowLabel: 'Loja', decimals: 1, ...extra }] : [] },
  },
});

describe('tabela cruzada no relatório', () => {
  it('HTML mostra cabeçalho, linhas e totais formatados; PDF é gerado', async () => {
    const g = await generate(TEMPLATE() as never, ROWS);
    const html = renderHtml(g.document);
    for (const s of ['Loja', 'jan', 'fev', 'Total', 'Norte', 'Leste', '45,0', '102,0']) expect(html).toContain(s);
    expect((await renderPdf(g.document)).subarray(0, 4).toString()).toBe('%PDF');
  });
  it('tabela grande quebra em várias páginas', async () => {
    const rows = Array.from({ length: 150 }, (_, i) => ({ loja: `L${String(i).padStart(3, '0')}`, mes: i % 2 ? 'a' : 'b', v: i }));
    const g = await generate(TEMPLATE({ rowLimit: 200 }) as never, rows);
    expect(g.document.pages.length).toBeGreaterThan(2);
    const all = g.document.pages.flatMap((p) => p.items).filter((i) => i.kind === 'text').map((i) => (i.kind === 'text' ? i.lines[0] : ''));
    expect(all).toEqual(expect.arrayContaining(['L000', 'L149', 'Total']));
  });
  it('Excel: valores numéricos de verdade, em colunas', async () => {
    const g = await generate(TEMPLATE() as never, ROWS);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await renderXlsx(g)) as never);
    const rows = wb.worksheets[0]!.getSheetValues().filter(Boolean) as any[];
    const total = rows.find((r) => r.includes('Total') && r.includes(102));
    expect(total).toBeTruthy();
    const norte = rows.find((r) => r.includes('Norte') && r.includes(45));
    expect(norte.filter((v: unknown) => typeof v === 'number')).toEqual([15, 30, 45]);
  });
  it('sem totais; outros elementos do resumo vêm depois; vazio não gera tabela', async () => {
    const t = TEMPLATE({ showTotals: false }) as any;
    t.bands.summary.elements.push({ type: 'text', x: 0, y: 0, width: 100, height: 14, text: 'FIM' });
    const html = renderHtml((await generate(t, ROWS)).document);
    expect(html).not.toContain('>Total<');
    expect(html.indexOf('Leste')).toBeLessThan(html.indexOf('FIM'));
    expect(renderHtml((await generate(TEMPLATE() as never, [])).document)).not.toContain('Total');
  });
  it('só no resumo; expressão inválida é apontada', () => {
    expect(validateTemplate(TEMPLATE({}, 'detail')).issues[0]!.message).toMatch(/só pode ficar no resumo/);
    expect(validateTemplate(TEMPLATE({ rowField: 'F.' })).issues.length).toBeGreaterThan(0);
    expect(validateTemplate(TEMPLATE()).issues).toEqual([]);
  });
});

describe('tabela cruzada: posição no resumo', () => {
  it('o que está acima vem antes, o que está abaixo vem depois; gráfico ao lado recebe dados', async () => {
    const t = TEMPLATE() as any;
    t.bands.summary.height = 200;
    const xt = t.bands.summary.elements[0]; xt.y = 60;
    t.bands.summary.elements.push(
      { type: 'text', x: 0, y: 0, width: 100, height: 14, text: 'TOPO' },
      { type: 'chart', x: 0, y: 20, width: 200, height: 30, category: 'F.loja', value: 'F.v' },
      { type: 'text', x: 0, y: 150, width: 100, height: 14, text: 'BASE' },
    );
    const g = await generate(t, ROWS);
    const html = renderHtml(g.document);
    expect(html.indexOf('TOPO')).toBeLessThan(html.indexOf('>Total<'));
    expect(html.indexOf('>Total<')).toBeLessThan(html.indexOf('BASE'));
    const chart = g.document.pages.flatMap((p) => p.items).find((i) => i.kind === 'chart');
    expect(chart && chart.kind === 'chart' && chart.data.categories.length).toBe(3);
  });
});
