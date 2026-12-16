import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate, renderHtml, renderPdf, renderXlsx, type Row } from '../src';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'out');

/** Dados determinísticos: 4 regiões x 40 linhas. */
function sampleRows(): Row[] {
  const regioes = ['Centro-Oeste', 'Nordeste', 'Sudeste', 'Sul'];
  const produtos = ['Notebook Pro 14"', 'Monitor 27" 4K com suporte ajustável e entrada USB-C', 'Teclado mecânico', 'Mouse sem fio', 'Cadeira ergonômica'];
  const rows: Row[] = [];
  for (const [ri, regiao] of regioes.entries()) {
    for (let i = 0; i < 40; i++) {
      const quantidade = ((i * 7 + ri * 3) % 9) + 1;
      rows.push({
        regiao,
        produto: produtos[(i + ri) % produtos.length],
        quantidade,
        valor: quantidade * (150 + ((i * 37) % 900)) + 0.5,
        data: `2026-0${(i % 9) + 1}-${String((i % 27) + 1).padStart(2, '0')}`,
      });
    }
  }
  return rows;
}

const template = JSON.parse(await readFile(join(here, 'sales.template.json'), 'utf8'));
const report = await generate(template, sampleRows(), { params: { dataInicio: '2026-01-01' } });

await mkdir(out, { recursive: true });
await writeFile(join(out, 'vendas.pdf'), await renderPdf(report.document));
await writeFile(join(out, 'vendas.xlsx'), await renderXlsx(report));
await writeFile(join(out, 'vendas.html'), renderHtml(report.document));

console.log(`linhas=${report.rowCount} páginas=${report.document.pages.length} → ${out}`);
