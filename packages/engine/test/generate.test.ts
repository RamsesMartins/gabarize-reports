import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  generate,
  ParameterError,
  RowLimitError,
  renderHtml,
  renderPdf,
  renderXlsx,
  validateTemplate,
  type Item,
  type Row,
  type TemplateInput,
} from '../src';

const sales = JSON.parse(readFileSync(new URL('../examples/sales.template.json', import.meta.url), 'utf8'));

const textsOf = (items: Item[]) =>
  items.filter((i): i is Extract<Item, { kind: 'text' }> => i.kind === 'text').map((i) => i.lines.join('\n'));

const rows: Row[] = [
  { regiao: 'Sul', produto: 'A', quantidade: 1, valor: 100, data: '2026-01-01' },
  { regiao: 'Sul', produto: 'B', quantidade: 2, valor: 50, data: '2026-01-02' },
  { regiao: 'Norte', produto: 'C', quantidade: 3, valor: 10, data: '2026-01-03' },
];
const params = { dataInicio: '2026-01-01' };

describe('fill: grupos e variáveis', () => {
  it('calcula subtotais por grupo e total geral', async () => {
    const r = await generate(sales, rows, { params });
    const all = r.document.pages.flatMap((p) => textsOf(p.items));
    expect(all).toContain('Região: Sul');
    expect(all).toContain('Região: Norte');
    // subtotais com reset por grupo: Sul = 100+50, Norte = 10
    expect(all.some((t) => t.includes('150,00'))).toBe(true);
    expect(all.some((t) => t.includes('10,00'))).toBe(true);
    // total geral = 160, ticket médio = 160/3
    expect(all.some((t) => t.includes('160,00'))).toBe(true);
    expect(all.some((t) => t.includes('53,33'))).toBe(true);
    expect(all).toContain('Total geral (3 lançamentos)');
  });

  it('ordem das bandas: header → detail → footer por grupo', async () => {
    const r = await generate(sales, rows, { params });
    expect(r.bands.map((b) => b.kind)).toEqual([
      'title',
      'groupHeader', 'detail', 'detail', 'groupFooter',
      'groupHeader', 'detail', 'groupFooter',
      'summary',
    ]);
  });

  it('sem dados imprime noData', async () => {
    const r = await generate(sales, [], { params });
    const all = r.document.pages.flatMap((p) => textsOf(p.items));
    expect(all).toContain('Nenhum registro encontrado.');
    expect(r.rowCount).toBe(0);
  });
});

describe('paginação', () => {
  const many: Row[] = Array.from({ length: 200 }, (_, i) => ({
    regiao: 'Sul', produto: `P${i}`, quantidade: 1, valor: 1, data: '2026-01-01',
  }));

  it('quebra em várias páginas e preenche PAGE_NUMBER/PAGE_COUNT', async () => {
    const r = await generate(sales, many, { params });
    const n = r.document.pages.length;
    expect(n).toBeGreaterThan(3);
    r.document.pages.forEach((p, i) => {
      expect(textsOf(p.items)).toContain(`Página ${i + 1} de ${n}`);
    });
  });

  it('nenhum item do corpo invade o rodapé nem as margens', async () => {
    const r = await generate(sales, many, { params });
    const limit = r.document.height - 36 - 20; // margem inferior + rodapé
    for (const p of r.document.pages) {
      for (const it of p.items) {
        if (it.kind === 'text' && it.lines[0]?.startsWith('Página')) continue;
        if (it.kind === 'text' && it.lines[0] === 'Gabarize Reports') continue;
        if (it.kind === 'line' && it.y >= limit) continue; // linha do rodapé
        expect(it.y + it.height).toBeLessThanOrEqual(limit + 0.01);
      }
    }
  });

  it('o cabeçalho de colunas repete em toda página', async () => {
    const r = await generate(sales, many, { params });
    for (const p of r.document.pages) expect(textsOf(p.items)).toContain('Produto');
  });

  it('título só na primeira página', async () => {
    const r = await generate(sales, many, { params });
    expect(textsOf(r.document.pages[0]!.items)).toContain('Vendas por Região');
    expect(textsOf(r.document.pages[1]!.items)).not.toContain('Vendas por Região');
  });

  it('stretch: texto longo cresce a banda e empurra as próximas', async () => {
    const long = 'palavra '.repeat(60);
    const r = await generate(sales, [{ ...rows[0], produto: long }, rows[1]!], { params });
    const details = r.bands.filter((b) => b.kind === 'detail');
    expect(details[0]!.height).toBeGreaterThan(details[1]!.height * 2);
  });
});

describe('parâmetros, limites e validação', () => {
  it('parâmetro obrigatório ausente', async () => {
    await expect(generate(sales, rows, {})).rejects.toBeInstanceOf(ParameterError);
  });

  it('converte tipos e rejeita data inválida', async () => {
    await expect(generate(sales, rows, { params: { dataInicio: 'ontem' } })).rejects.toBeInstanceOf(ParameterError);
  });

  it('limite de linhas', async () => {
    await expect(generate(sales, rows, { params, maxRows: 2 })).rejects.toBeInstanceOf(RowLimitError);
  });

  it('aceita fonte de dados assíncrona (streaming)', async () => {
    async function* gen() { for (const r of rows) yield r; }
    const r = await generate(sales, gen(), { params });
    expect(r.rowCount).toBe(3);
  });

  it('validateTemplate aponta o caminho da expressão inválida', () => {
    const bad: TemplateInput = {
      schemaVersion: 1,
      name: 'x',
      bands: { detail: { height: 10, elements: [{ type: 'text', x: 0, y: 0, width: 10, height: 10, text: '{{ F.a + }}' }] } },
    };
    const { issues } = validateTemplate(bad);
    expect(issues[0]!.path).toBe('bands.detail.elements.0.text');
  });

  it('validateTemplate rejeita estrutura inválida e resetGroup inexistente', () => {
    expect(validateTemplate({ schemaVersion: 2 }).issues.length).toBeGreaterThan(0);
    const t = { schemaVersion: 1, name: 'x', variables: [{ name: 'v', calculation: 'sum', resetType: 'group', resetGroup: 'nada' }] };
    expect(validateTemplate(t).issues[0]!.message).toBe('grupo inexistente');
  });

  it('printWhen oculta elementos', async () => {
    const t: TemplateInput = {
      schemaVersion: 1,
      name: 'x',
      bands: {
        detail: {
          height: 14,
          elements: [
            { type: 'text', x: 0, y: 0, width: 100, height: 14, text: 'sempre' },
            { type: 'text', x: 100, y: 0, width: 100, height: 14, text: 'caro', printWhen: 'F.valor > 50' },
          ],
        },
      },
    };
    const r = await generate(t, [{ valor: 10 }, { valor: 99 }]);
    const [a, b] = r.bands;
    expect(textsOf(a!.items)).toEqual(['sempre']);
    expect(textsOf(b!.items)).toEqual(['sempre', 'caro']);
  });
});

describe('renderers', () => {
  it('PDF válido com uma página por página do documento', async () => {
    const r = await generate(sales, rows, { params });
    const pdf = await renderPdf(r.document);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it('XLSX válido (zip) e com células numéricas tipadas', async () => {
    const r = await generate(sales, rows, { params });
    const xlsx = await renderXlsx(r);
    expect(xlsx.subarray(0, 2).toString()).toBe('PK');

    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx as any);
    const ws = wb.worksheets[0]!;
    const numeric: number[] = [];
    ws.eachRow((row) => row.eachCell((c) => typeof c.value === 'number' && numeric.push(c.value)));
    expect(numeric).toContain(100);
    expect(numeric).toContain(1); // quantidade como número
  });

  it('format: PDF/HTML formatado, XLSX tipado com máscara', async () => {
    const r = await generate(sales, rows, { params });
    const all = r.document.pages.flatMap((p) => textsOf(p.items));
    expect(all).toContain('01/01/2026');
    expect(all).toContain('100,00');

    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await renderXlsx(r)) as any);
    let money: any, date: any;
    wb.worksheets[0]!.eachRow((row) =>
      row.eachCell((c) => {
        if (c.value === 100) money = c;
        if (c.value instanceof Date) date ??= c;
      }),
    );
    expect(money.numFmt).toBe('#,##0.00');
    expect(date.numFmt).toBe('dd/mm/yyyy');
  });

  it('HTML escapa conteúdo (sem XSS)', async () => {
    const r = await generate(sales, [{ ...rows[0], produto: '<script>alert(1)</script>' }], { params });
    const html = renderHtml(r.document);
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
  });
});
