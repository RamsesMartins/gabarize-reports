import type { TemplateInput } from '@gabarize/engine';

interface Field {
  name: string;
  type: 'string' | 'number' | 'date' | 'boolean';
  dbType?: string;
}

/** Contagens e chaves (int, bigint, smallint, serial...) aparecem sem casas decimais. */
export const isIntegerDbType = (t?: string) => !!t && /^((tiny|small|medium|big)?int(eger)?[0-9]*|int[248]|(big|small)?serial)(\s|\(|$)/i.test(t.trim());

const CONTENT_WIDTH = 523; // A4 retrato com margens de 36pt

/** Template inicial para um relatório novo: título, cabeçalho de colunas e detalhe com os campos do dataset. */
/** Palpite pelo nome: `inicio`, `fim`, `data_venda`, `dt_corte`... são datas. O TI ajusta no designer se errar. */
const DATE_NAME = /^(inicio|fim|ini|data|dt)(_|$)|(_|^)(data|dt|inicio|fim)$/i;
export const guessType = (name: string): 'date' | 'string' => (DATE_NAME.test(name) ? 'date' : 'string');

/** `paramNames`: parâmetros `$P{x}` do SQL do dataset; já nascem declarados (obrigatórios) para o relatório poder ser publicado. */
export function starterTemplate(name: string, fields: Field[], paramNames: string[] = []): TemplateInput {
  const cols = fields.slice(0, 8);
  const w = cols.length ? CONTENT_WIDTH / cols.length : CONTENT_WIDTH;
  return {
    schemaVersion: 1,
    name,
    page: { size: 'A4', orientation: cols.length > 5 ? 'landscape' : 'portrait', margins: { top: 36, right: 36, bottom: 36, left: 36 } },
    styles: { th: { bold: true, background: '#1f2937', color: '#ffffff', padding: 4, valign: 'middle' } },
    parameters: paramNames.map((n) => ({ name: n, type: guessType(n), required: true })),
    fields: fields.map((f) => ({ name: f.name, type: f.type })),
    bands: {
      title: { height: 36, elements: [{ type: 'text', x: 0, y: 0, width: CONTENT_WIDTH, height: 28, text: name, style: { fontSize: 18, bold: true } }] },
      columnHeader: {
        height: 20,
        elements: cols.map((f, i) => ({
          type: 'text' as const, x: i * w, y: 0, width: w, height: 20, text: f.name, styleRef: 'th',
          style: f.type === 'number' ? { align: 'right' as const } : undefined,
        })),
      },
      detail: {
        height: 16,
        elements: cols.map((f, i) => ({
          type: 'text' as const, x: i * w, y: 0, width: w, height: 16, stretch: true, text: `{{ F.${f.name} }}`,
          format: f.type === 'number' ? (isIntegerDbType(f.dbType) ? ('integer' as const) : ('number' as const)) : f.type === 'date' ? ('date' as const) : undefined,
          style: f.type === 'number' ? { align: 'right' as const } : undefined,
        })),
      },
      pageFooter: {
        height: 20,
        elements: [{ type: 'text', x: 0, y: 5, width: CONTENT_WIDTH, height: 14, text: 'Página {{ PAGE_NUMBER }} de {{ PAGE_COUNT }}', style: { fontSize: 8, align: 'right', color: '#6b7280' } }],
      },
    },
  };
}
