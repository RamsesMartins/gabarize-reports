import { evaluateBand } from './bands';
import { compileExpression, ExpressionError, parseInterpolation } from './expression';
import { buildBands, type Row } from './fill';
import { defaultMeasurer, type TextMeasurer } from './measure';
import type { GeneratedReport } from './model';
import { paginate } from './paginate';
import { resolveParameters } from './params';
import { TemplateSchema, type Band, type Template, type TemplateInput } from './schema';

export interface TemplateIssue {
  path: string;
  message: string;
}

/** Valida a estrutura (Zod) e compila todas as expressões. Usado no salvamento do designer. */
export function validateTemplate(input: unknown): { template?: Template; issues: TemplateIssue[] } {
  const parsed = TemplateSchema.safeParse(input);
  if (!parsed.success) {
    return {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  const t = parsed.data;
  const issues: TemplateIssue[] = [];
  const check = (path: string, src: string | undefined, interpolated = false) => {
    if (!src) return;
    try {
      if (interpolated) parseInterpolation(src);
      else compileExpression(src);
    } catch (e) {
      issues.push({ path, message: e instanceof ExpressionError ? e.message : String(e) });
    }
  };
  const checkBand = (path: string, band?: Band) =>
    band?.elements.forEach((el, i) => {
      check(`${path}.elements.${i}.printWhen`, el.printWhen);
      if (el.type === 'text') check(`${path}.elements.${i}.text`, el.text, true);
      if (el.type === 'image') check(`${path}.elements.${i}.src`, el.src, true);
    });

  for (const [k, band] of Object.entries(t.bands)) checkBand(`bands.${k}`, band);
  t.groups.forEach((g, i) => {
    check(`groups.${i}.expression`, g.expression);
    checkBand(`groups.${i}.header`, g.header);
    checkBand(`groups.${i}.footer`, g.footer);
    if (t.groups.findIndex((o) => o.name === g.name) !== i) issues.push({ path: `groups.${i}.name`, message: 'nome duplicado' });
  });
  t.variables.forEach((v, i) => {
    check(`variables.${i}.expression`, v.expression);
    if (v.resetType === 'group' && !t.groups.some((g) => g.name === v.resetGroup)) {
      issues.push({ path: `variables.${i}.resetGroup`, message: 'grupo inexistente' });
    }
  });
  return { template: issues.length ? undefined : t, issues };
}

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
