import { z } from 'zod';

/** Unidade de todo o layout: pontos (pt). A4 = 595.28 x 841.89 */

export const StyleSchema = z
  .object({
    fontSize: z.number().positive(),
    bold: z.boolean(),
    italic: z.boolean(),
    align: z.enum(['left', 'center', 'right']),
    valign: z.enum(['top', 'middle', 'bottom']),
    color: z.string(),
    background: z.string(),
    borderColor: z.string(),
    borderWidth: z.number().min(0),
    padding: z.number().min(0),
  })
  .partial();
export type Style = z.infer<typeof StyleSchema>;

const Box = {
  id: z.string().optional(),
  x: z.number().min(0),
  y: z.number().min(0),
  width: z.number().positive(),
  height: z.number().positive(),
  /** Expressão booleana; se falsa, o elemento não é impresso. */
  printWhen: z.string().optional(),
};

export const TextElementSchema = z.object({
  type: z.literal('text'),
  ...Box,
  /** Texto com interpolação `{{ expressão }}`. */
  text: z.string(),
  style: StyleSchema.optional(),
  /** Nome de um estilo em `template.styles`. */
  styleRef: z.string().optional(),
  /** Se true, o elemento cresce em altura conforme o texto quebra. */
  stretch: z.boolean().default(false),
  /**
   * Formatação aplicada quando o texto é uma única expressão. No PDF/HTML mostra o valor
   * formatado; no XLSX o valor continua tipado (número/data) com máscara de célula.
   */
  format: z.enum(['number', 'integer', 'currency', 'date']).optional(),
  /** Casas decimais para `number`. Padrão 2. */
  decimals: z.number().int().min(0).max(10).optional(),
});

export const RectElementSchema = z.object({
  type: z.literal('rect'),
  ...Box,
  style: StyleSchema.optional(),
});

export const LineElementSchema = z.object({
  type: z.literal('line'),
  ...Box,
  height: z.number().min(0),
  color: z.string().default('#000000'),
  strokeWidth: z.number().positive().default(0.5),
});

export const ImageElementSchema = z.object({
  type: z.literal('image'),
  ...Box,
  /** Data URI (PNG/JPEG) ou expressão `{{ F.logo }}` que resolve para data URI. */
  src: z.string(),
});

export const ChartElementSchema = z.object({
  type: z.literal('chart'),
  ...Box,
  chartType: z.enum(['bar', 'hbar', 'line', 'pie']).default('bar'),
  title: z.string().max(200).optional(),
  /** Expressão que dá o nome de cada categoria (ex.: `F.loja`). */
  category: z.string().min(1),
  /** Expressão numérica agregada por categoria. Sem ela, conta linhas. */
  value: z.string().optional(),
  aggregate: z.enum(['sum', 'count', 'avg', 'min', 'max']).default('sum'),
  /** Segunda dimensão: uma série por valor (barras agrupadas / várias linhas). */
  series: z.string().optional(),
  sort: z.enum(['none', 'asc', 'desc']).default('none'),
  /** Máximo de categorias; o excedente de soma/contagem vira "Outros". */
  limit: z.number().int().min(1).max(100).default(12),
  showValues: z.boolean().default(false),
  legend: z.boolean().default(true),
  decimals: z.number().int().min(0).max(6).default(0),
});
export type ChartElement = z.infer<typeof ChartElementSchema>;

export const CrosstabElementSchema = z.object({
  type: z.literal('crosstab'),
  ...Box,
  /** Expressão que dá o nome de cada linha da tabela. */
  rowField: z.string().min(1),
  /** Expressão cujos valores viram as colunas. */
  columnField: z.string().min(1),
  value: z.string().optional(),
  aggregate: z.enum(['sum', 'count', 'avg', 'min', 'max']).default('sum'),
  sortRows: z.enum(['none', 'asc', 'desc']).default('none'),
  rowLimit: z.number().int().min(1).max(500).default(100),
  /** Máximo de colunas; ficam as de maior total. */
  columnLimit: z.number().int().min(1).max(20).default(8),
  showTotals: z.boolean().default(true),
  decimals: z.number().int().min(0).max(6).default(0),
  /** Título da primeira coluna (ex.: "Loja"). */
  rowLabel: z.string().max(60).optional(),
  rowLabelWidth: z.number().positive().optional(),
  rowHeight: z.number().min(10).max(60).default(16),
  fontSize: z.number().min(6).max(16).default(9),
});
export type CrosstabElement = z.infer<typeof CrosstabElementSchema>;

export const ElementSchema = z.discriminatedUnion('type', [
  TextElementSchema,
  RectElementSchema,
  LineElementSchema,
  ImageElementSchema,
  ChartElementSchema,
  CrosstabElementSchema,
]);
export type Element = z.infer<typeof ElementSchema>;
export type TextElement = z.infer<typeof TextElementSchema>;

export const BandSchema = z.object({
  height: z.number().min(0),
  elements: z.array(ElementSchema).default([]),
});
export type Band = z.infer<typeof BandSchema>;

const Identifier = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'identificador inválido');

export const ParameterSchema = z.object({
  name: Identifier,
  type: z.enum(['string', 'number', 'date', 'boolean']),
  label: z.string().optional(),
  required: z.boolean().default(false),
  default: z.unknown().optional(),
  /** Lista fixa de opções (para parâmetros de seleção). */
  options: z.array(z.object({ value: z.unknown(), label: z.string() })).optional(),
  /** Seleção múltipla: o valor é uma lista (use `IN ($P{x})` ou `$X{IN, coluna, x}` na consulta). */
  multiple: z.boolean().optional(),
  /**
   * Opções vindas do banco: consulta que devolve `value` e (opcional) `label` — as duas primeiras colunas.
   * Pode usar `$P{outro}` de outros parâmetros (lista dependente). Roda na conexão do relatório.
   */
  lookup: z.object({ sql: z.string().max(20_000) }).optional(),
});
export type Parameter = z.infer<typeof ParameterSchema>;

export const FieldSchema = z.object({
  name: Identifier,
  type: z.enum(['string', 'number', 'date', 'boolean']).default('string'),
});

export const GroupSchema = z.object({
  name: Identifier,
  /** Expressão cujo valor define a quebra do grupo. */
  expression: z.string(),
  header: BandSchema.optional(),
  footer: BandSchema.optional(),
});
export type Group = z.infer<typeof GroupSchema>;

export const VariableSchema = z.object({
  name: Identifier,
  calculation: z.enum(['sum', 'count', 'avg', 'min', 'max', 'first']),
  /** Valor acumulado por linha. Opcional para `count` (conta linhas). */
  expression: z.string().optional(),
  resetType: z.enum(['report', 'group']).default('report'),
  resetGroup: z.string().optional(),
});
export type Variable = z.infer<typeof VariableSchema>;

export const PageSchema = z.object({
  size: z.enum(['A4', 'A3', 'LETTER', 'LEGAL']).default('A4'),
  orientation: z.enum(['portrait', 'landscape']).default('portrait'),
  margins: z
    .object({
      top: z.number().min(0).default(36),
      right: z.number().min(0).default(36),
      bottom: z.number().min(0).default(36),
      left: z.number().min(0).default(36),
    })
    .default({}),
});

export const TemplateSchema = z.object({
  schemaVersion: z.literal(1),
  name: z.string().min(1),
  page: PageSchema.default({}),
  styles: z.record(StyleSchema).default({}),
  parameters: z.array(ParameterSchema).default([]),
  fields: z.array(FieldSchema).default([]),
  groups: z.array(GroupSchema).default([]),
  variables: z.array(VariableSchema).default([]),
  bands: z
    .object({
      title: BandSchema.optional(),
      pageHeader: BandSchema.optional(),
      columnHeader: BandSchema.optional(),
      detail: BandSchema.optional(),
      pageFooter: BandSchema.optional(),
      summary: BandSchema.optional(),
      noData: BandSchema.optional(),
    })
    .default({}),
});

/** Template como o usuário escreve (defaults opcionais). */
export type TemplateInput = z.input<typeof TemplateSchema>;
/** Template normalizado (defaults aplicados). */
export type Template = z.output<typeof TemplateSchema>;

export const PAGE_SIZES: Record<string, [number, number]> = {
  A4: [595.28, 841.89],
  A3: [841.89, 1190.55],
  LETTER: [612, 792],
  LEGAL: [612, 1008],
};
