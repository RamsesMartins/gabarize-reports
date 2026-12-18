import {
  compileExpression,
  FUNCTIONS,
  evalInterpolation,
  parseInterpolation,
  type Scope,
} from './expression';
import { emptyChart } from './chart';
import { lineHeight, wrapText, type TextMeasurer } from './measure';
import type { BandInstance, BandKind, Item, ResolvedStyle } from './model';
import type { Band, Style, Template } from './schema';

const DEFAULT_STYLE: ResolvedStyle = {
  fontSize: 10,
  bold: false,
  italic: false,
  align: 'left',
  valign: 'top',
  color: '#000000',
  borderWidth: 0,
  padding: 2,
};

export function resolveStyle(template: Template, ref?: string, inline?: Style): ResolvedStyle {
  const base = ref ? template.styles[ref] : undefined;
  return { ...DEFAULT_STYLE, ...base, ...inline } as ResolvedStyle;
}

/** Avalia uma banda: resolve expressões, quebra texto e calcula a altura final. */
export function evaluateBand(
  template: Template,
  band: Band,
  kind: BandKind,
  scope: Scope,
  measurer: TextMeasurer,
  group?: string,
): BandInstance {
  const items: Item[] = [];
  let height = band.height;

  for (const el of band.elements) {
    if (el.printWhen && !compileExpression(el.printWhen)(scope)) continue;

    switch (el.type) {
      case 'text': {
        const style = resolveStyle(template, el.styleRef, el.style);
        const interp = evalInterpolation(parseInterpolation(el.text), scope);
        const raw = interp.raw;
        let text = interp.text;
        if (el.format && raw != null && raw !== '') {
          const fmt = {
            number: () => FUNCTIONS.fmtNumber!(raw, el.decimals ?? 2),
            integer: () => FUNCTIONS.fmtNumber!(raw, 0),
            currency: () => FUNCTIONS.fmtCurrency!(raw),
            date: () => FUNCTIONS.fmtDate!(raw),
          }[el.format];
          text = String(fmt());
        }
        const font = { fontSize: style.fontSize, bold: style.bold, italic: style.italic };
        const inner = Math.max(1, el.width - 2 * style.padding);
        let lines = wrapText(text, inner, font, measurer);
        const lh = lineHeight(style.fontSize);
        let h = el.height;
        if (el.stretch) {
          h = Math.max(el.height, lines.length * lh + 2 * style.padding);
        } else {
          const maxLines = Math.max(1, Math.floor((el.height - 2 * style.padding) / lh));
          if (lines.length > maxLines) lines = lines.slice(0, maxLines);
        }
        items.push({ kind: 'text', x: el.x, y: el.y, width: el.width, height: h, lines, raw, format: el.format, decimals: el.decimals, style });
        height = Math.max(height, el.y + h);
        break;
      }
      case 'rect':
        items.push({
          kind: 'rect',
          x: el.x,
          y: el.y,
          width: el.width,
          height: el.height,
          style: resolveStyle(template, undefined, el.style),
        });
        break;
      case 'line':
        items.push({
          kind: 'line',
          x: el.x,
          y: el.y,
          width: el.width,
          height: el.height,
          color: el.color,
          strokeWidth: el.strokeWidth,
        });
        break;
      case 'chart':
        items.push({
          kind: 'chart', x: el.x, y: el.y, width: el.width, height: el.height,
          spec: { chartType: el.chartType, title: el.title, showValues: el.showValues, legend: el.legend, decimals: el.decimals },
          data: emptyChart(), source: el,
        } as Item);
        break;
      case 'image': {
        const { text } = evalInterpolation(parseInterpolation(el.src), scope);
        if (text) items.push({ kind: 'image', x: el.x, y: el.y, width: el.width, height: el.height, src: text });
        break;
      }
    }
  }
  return { kind, group, height, items };
}
