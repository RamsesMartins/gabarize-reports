import { evaluateBand } from './bands';
import { buildBands, type Row } from './fill';
import { defaultMeasurer, type TextMeasurer } from './measure';
import type { GeneratedReport } from './model';
import { paginate } from './paginate';
import { resolveParameters } from './params';
import type { Template, TemplateInput } from './schema';
import { validateTemplate } from './validate';

export interface GenerateOptions {
  params?: Record<string, unknown>;
  /** Limite de linhas (proteção de memória). Padrão 100.000. */
  maxRows?: number;
  measurer?: TextMeasurer;
}

/** Pipeline completo: valida parâmetros → bandas → páginas. */
export async function generate(
  templateInput: TemplateInput | Template,
  rows: Iterable<Row> | AsyncIterable<Row>,
  options: GenerateOptions = {},
): Promise<GeneratedReport> {
  const { template, issues } = validateTemplate(templateInput);
  if (!template) throw new Error(`Template inválido: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);

  const measurer = options.measurer ?? defaultMeasurer();
  const params = resolveParameters(template, options.params);
  const { bands, rowCount, variables } = await buildBands(template, rows, params, measurer, options.maxRows);
  const document = paginate(template, bands, params, variables, measurer);

  const columnHeader = template.bands.columnHeader
    ? evaluateBand(template, template.bands.columnHeader, 'columnHeader', { F: {}, P: params, V: variables }, measurer)
    : undefined;

  return { document, bands, columnHeader, rowCount };
}
