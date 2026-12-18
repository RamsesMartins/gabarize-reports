import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { ChartCollector, generate, layoutChart, renderHtml, renderPdf, renderXlsx, validateTemplate, ChartElementSchema } from '../src';

const ROWS = [
  { loja: 'Norte', mes: 'jan', v: 10 }, { loja: 'Norte', mes: 'fev', v: 30 },
  { loja: 'Sul', mes: 'jan', v: 5 }, { loja: 'Sul', mes: 'fev', v: 7 }, { loja: 'Leste', mes: 'jan', v: 50 },
];
const el = (over: object = {}) => ChartElementSchema.parse({ type: 'chart', x: 0, y: 0, width: 400, height: 200, category: 'F.loja', value: 'F.v', ...over });
const collect = (over: object = {}) => {
  const c = new ChartCollector(el(over));
  for (const F of ROWS) c.add({ F, P: {}, V: {}, ROW_NUMBER: 1 });
  return c.result();
};

describe('gráficos: agregação', () => {
  it('soma por categoria, na ordem em que aparecem', () => {
    expect(collect()).toEqual({ categories: ['Norte', 'Sul', 'Leste'], series: [{ name: 'Soma', values: [40, 12, 50] }] });
  });
  it('contagem sem valor, média, mínimo e máximo', () => {
    expect(collect({ value: undefined, aggregate: 'count' }).series[0]!.values).toEqual([2, 2, 1]);
    expect(collect({ aggregate: 'avg' }).series[0]!.values).toEqual([20, 6, 50]);
    expect(collect({ aggregate: 'min' }).series[0]!.values).toEqual([10, 5, 50]);
    expect(collect({ aggregate: 'max' }).series[0]!.values).toEqual([30, 7, 50]);
  });
  it('séries por segunda dimensão e ordenação', () => {
    const d = collect({ series: 'F.mes', sort: 'desc' });
    expect(d.categories).toEqual(['Leste', 'Norte', 'Sul']);
    expect(d.series.map((s) => s.name)).toEqual(['jan', 'fev']);
    expect(d.series[1]!.values).toEqual([null, 30, 7]); // Leste não tem "fev"
  });
  it('limite agrupa o excedente em "Outros" (soma) ou corta (média)', () => {
    expect(collect({ sort: 'desc', limit: 2 })).toMatchObject({ categories: ['Leste', 'Outros'], series: [{ values: [50, 52] }] });
    expect(collect({ sort: 'desc', limit: 2, aggregate: 'avg' }).categories).toEqual(['Leste', 'Norte']);
  });
  it('valor vazio ou não numérico não entra', () => {
    const c = new ChartCollector(el());
    for (const v of [null, '', 'x', 4]) c.add({ F: { loja: 'A', v }, P: {}, V: {}, ROW_NUMBER: 1 });
    expect(c.result().series[0]!.values).toEqual([4]);
  });
});

describe('gráficos: geometria', () => {
  const data = collect({ series: 'F.mes' });
  const kinds = (type: string, d = data) => layoutChart({ chartType: type as never, showValues: true, legend: true, decimals: 0 }, d, 400, 200).map((p) => p.t);
  it('barras e barras horizontais desenham retângulos dentro da área', () => {
    for (const type of ['bar', 'hbar']) {
      const prims = layoutChart({ chartType: type as never, showValues: false, legend: true, decimals: 0 }, data, 400, 200);
      const rects = prims.filter((p) => p.t === 'rect');
      expect(rects.length).toBeGreaterThanOrEqual(5);
      for (const r of rects) if (r.t === 'rect') { expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.w).toBeLessThanOrEqual(400.5); expect(r.y + r.h).toBeLessThanOrEqual(200.5); }
    }
  });
  it('linha desenha polilinhas e pontos; pizza desenha fatias e legenda', () => {
    expect(kinds('line')).toContain('poly');
    expect(kinds('line')).toContain('circle');
    expect(kinds('pie', collect())).toContain('path');
    expect(layoutChart({ chartType: 'pie', showValues: false, legend: true, decimals: 0 }, collect(), 400, 200).filter((p) => p.t === 'text').length).toBeGreaterThan(3);
  });
  it('sem dados mostra aviso; valores negativos ficam abaixo da linha zero', () => {
    const none = layoutChart({ chartType: 'bar', showValues: false, legend: true, decimals: 0 }, { categories: [], series: [] }, 300, 100);
    expect(none.some((p) => p.t === 'text' && p.s === 'Sem dados')).toBe(true);
    const neg = layoutChart({ chartType: 'bar', showValues: false, legend: false, decimals: 0 }, { categories: ['a', 'b'], series: [{ name: 's', values: [10, -10] }] }, 300, 150);
    const zero = neg.find((p) => p.t === 'line' && p.stroke === '#6b7280');
    const bars = neg.filter((p) => p.t === 'rect');
    if (zero?.t === 'line' && bars[0]?.t === 'rect' && bars[1]?.t === 'rect') {
      expect(bars[0].y + bars[0].h).toBeCloseTo(zero.y1, 0);
      expect(bars[1].y).toBeCloseTo(zero.y1, 0);
    } else throw new Error('barras não encontradas');
  });
});

const TEMPLATE = (chartAt: 'summary' | 'detail' = 'summary') => ({
  schemaVersion: 1, name: 'G', fields: [{ name: 'loja', type: 'string' }, { name: 'v', type: 'number' }],
  bands: {
    title: { height: 30, elements: [{ type: 'text', x: 0, y: 0, width: 200, height: 20, text: 'Vendas' }] },
    detail: { height: 14, elements: chartAt === 'detail' ? [{ type: 'chart', x: 0, y: 0, width: 100, height: 14, category: 'F.loja' }] : [{ type: 'text', x: 0, y: 0, width: 100, height: 14, text: '{{ F.loja }}' }] },
    summary: { height: 180, elements: chartAt === 'summary' ? [{ type: 'chart', x: 0, y: 0, width: 400, height: 170, chartType: 'bar', title: 'Por loja', category: 'F.loja', value: 'F.v', showValues: true }] : [] },
  },
});

describe('gráficos no relatório', () => {
  it('HTML tem o SVG com as barras e os valores; PDF e Excel são gerados', async () => {
    const g = await generate(TEMPLATE() as never, ROWS);
    const html = renderHtml(g.document);
    expect(html).toContain('<svg');
    expect(html).toContain('Por loja');
    expect((html.match(/<rect /g) ?? []).length).toBeGreaterThanOrEqual(3);
    const pdf = await renderPdf(g.document);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.length).toBeGreaterThan(1500);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await renderXlsx(g)) as never);
    const cells = wb.worksheets[0]!.getSheetValues().flat().map(String);
    expect(cells).toEqual(expect.arrayContaining(['Por loja', 'Categoria', 'Soma', 'Norte', '40', 'Leste', '50']));
  });
  it('título com gráfico recebe os dados mesmo sendo impresso antes das linhas', async () => {
    const t = TEMPLATE() as any;
    t.bands.title.elements.push({ type: 'chart', x: 0, y: 0, width: 200, height: 20, category: 'F.loja', value: 'F.v' });
    const g = await generate(t, ROWS);
    const charts = g.document.pages[0]!.items.filter((i) => i.kind === 'chart');
    expect(charts).toHaveLength(2);
    expect(charts.every((c) => c.kind === 'chart' && c.data.categories.length === 3)).toBe(true);
  });
  it('sem linhas, o gráfico do resumo não aparece (banda "sem dados")', async () => {
    const g = await generate(TEMPLATE() as never, []);
    expect(renderHtml(g.document)).not.toContain('Por loja');
  });
  it('só é aceito no título e no resumo; expressão inválida é apontada', () => {
    const bad = validateTemplate(TEMPLATE('detail'));
    expect(bad.issues[0]!.message).toMatch(/título ou no resumo/);
    const t = TEMPLATE() as any;
    t.bands.summary.elements[0].value = 'F.v +';
    expect(validateTemplate(t).issues.length).toBeGreaterThan(0);
    expect(validateTemplate(TEMPLATE()).issues).toEqual([]);
  });
});

describe('gráficos: rótulos do eixo', () => {
  it('tira o prefixo comum das categorias do eixo, mas mantém o nome completo na legenda da pizza', async () => {
    const { sharedPrefix } = await import('../src/chart');
    expect(sharedPrefix(['Gabarize Express A', 'Gabarize Super B', 'Gabarize Hiper C'])).toBe('Gabarize ');
    expect(sharedPrefix(['Loja Norte', 'Loja Sul'])).toBe(''); // poucas categorias: não mexe
    expect(sharedPrefix(['Gabarize', 'Gabarize Super', 'Gabarize Hiper'])).toBe(''); // não pode sobrar nada vazio
    const d = { categories: ['Gabarize Express A', 'Gabarize Super B', 'Gabarize Hiper C'], series: [{ name: 's', values: [1, 2, 3] }] };
    const bar = layoutChart({ chartType: 'bar', showValues: false, legend: false, decimals: 0 }, d, 300, 150).filter((p) => p.t === 'text').map((p) => (p.t === 'text' ? p.s : ''));
    expect(bar).toEqual(expect.arrayContaining(['Express A', 'Super B', 'Hiper C']));
    const pie = layoutChart({ chartType: 'pie', showValues: false, legend: true, decimals: 0 }, d, 300, 150).filter((p) => p.t === 'text').map((p) => (p.t === 'text' ? p.s : ''));
    expect(pie.some((s) => s.startsWith('Gabarize Express A'))).toBe(true);
  });
});
