import ExcelJS from 'exceljs';
import type { BandInstance, GeneratedReport, Item } from '../model';

type TextItem = Extract<Item, { kind: 'text' }>;

const argb = (c?: string) => {
  if (!c || !/^#[0-9a-fA-F]{6}$/.test(c)) return undefined;
  return `FF${c.slice(1).toUpperCase()}`;
};

/**
 * Exporta o corpo do relatório: cada instância de banda vira uma linha; cada texto vira uma
 * célula na coluna correspondente à sua posição X. Valores numéricos/datas mantêm o tipo.
 * (Cabeçalho/rodapé de página não entram: não fazem sentido em planilha.)
 */
export async function renderXlsx(report: GeneratedReport, sheetName = 'Relatório'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Gabarize Reports';
  const ws = wb.addWorksheet(sheetName.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));

  const first = report.bands[0];
  const ordered: BandInstance[] = [];
  if (first?.kind === 'title') ordered.push(first);
  if (report.columnHeader) ordered.push(report.columnHeader);
  ordered.push(...report.bands.filter((b) => b !== first || first.kind !== 'title'));

  const texts = (b: BandInstance) =>
    b.items.filter((i): i is TextItem => i.kind === 'text').sort((a, b2) => a.x - b2.x);

  // Colunas = posições X distintas (arredondadas), em ordem.
  const xs = [...new Set(ordered.flatMap((b) => texts(b).map((t) => Math.round(t.x))))].sort((a, b) => a - b);
  const colOf = new Map(xs.map((x, i) => [x, i + 1]));
  const widthOf = new Map<number, number>();
  for (const b of ordered) {
    if (b.kind === 'title') continue;
    for (const t of texts(b)) widthOf.set(Math.round(t.x), Math.max(widthOf.get(Math.round(t.x)) ?? 0, t.width));
  }
  xs.forEach((x, i) => {
    ws.getColumn(i + 1).width = Math.max(8, Math.min(60, (widthOf.get(x) ?? 80) / 5.2));
  });

  for (const b of ordered) {
    const row = ws.addRow([]);
    for (const t of texts(b)) {
      const cell = row.getCell(colOf.get(Math.round(t.x))!);
      let raw = t.raw;
      if (t.format === 'date' && typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
        raw = new Date(`${raw.slice(0, 10)}T00:00:00Z`); // data pura, sem fuso
      }
      if ((t.format === 'number' || t.format === 'integer' || t.format === 'currency') && typeof raw === 'string' && raw !== '' && Number.isFinite(Number(raw))) {
        raw = Number(raw); // DECIMAL/NUMERIC costumam vir como string dos drivers
      }
      cell.value =
        typeof raw === 'number' || raw instanceof Date || typeof raw === 'boolean'
          ? raw
          : t.lines.join('\n');
      if (typeof raw === 'number') {
        const d = t.format === 'integer' ? 0 : (t.decimals ?? 2);
        const mask = d ? `#,##0.${'0'.repeat(d)}` : '#,##0';
        cell.numFmt = t.format === 'currency' ? `"R$" ${mask}` : t.format ? mask : 'General';
      } else if (raw instanceof Date) cell.numFmt = 'dd/mm/yyyy';
      if (typeof raw === 'number') cell.alignment = { horizontal: t.style.align === 'left' ? 'right' : t.style.align };
      else cell.alignment = { horizontal: t.style.align, wrapText: t.lines.length > 1, vertical: 'top' };
      cell.font = { bold: t.style.bold, italic: t.style.italic, size: t.style.fontSize, color: argb(t.style.color) ? { argb: argb(t.style.color)! } : undefined };
      const bg = argb(t.style.background);
      if (bg) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
    }
    if (b.kind === 'columnHeader') row.font = { bold: true };
  }

  // gráficos: a planilha não desenha gráficos, então entram como tabela de dados (categoria × série)
  const charts = ordered.flatMap((b) => b.items.filter((i): i is Extract<Item, { kind: 'chart' }> => i.kind === 'chart'));
  for (const ch of charts) {
    ws.addRow([]);
    const t = ws.addRow([ch.spec.title ?? 'Gráfico']);
    t.font = { bold: true };
    const head = ws.addRow(['Categoria', ...ch.data.series.map((s) => s.name)]);
    head.font = { bold: true };
    ch.data.categories.forEach((c, i) => {
      const r = ws.addRow([c, ...ch.data.series.map((s) => s.values[i] ?? null)]);
      r.eachCell((cell, col) => { if (col > 1) cell.numFmt = ch.spec.decimals ? `#,##0.${'0'.repeat(ch.spec.decimals)}` : '#,##0.##'; });
    });
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
