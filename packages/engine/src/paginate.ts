import { evaluateBand } from './bands';
import type { TextMeasurer } from './measure';
import type { BandInstance, Item, LayoutDocument, PageLayout } from './model';
import { PAGE_SIZES, type Template } from './schema';

export function pageDimensions(template: Template): { width: number; height: number } {
  const [w, h] = PAGE_SIZES[template.page.size]!;
  return template.page.orientation === 'landscape' ? { width: h, height: w } : { width: w, height: h };
}

const shift = (items: Item[], dx: number, dy: number): Item[] =>
  items.map((it) => ({ ...it, x: it.x + dx, y: it.y + dy }));

interface DraftPage {
  headerTop: number;
  bodyTop: number;
  placed: { inst: BandInstance; y: number }[];
}

/**
 * Estágio 2: distribui as bandas em páginas e aplica header/column header/footer de cada página.
 * Header e footer têm altura fixa (a declarada); por isso o total de páginas é conhecido antes
 * de avaliá-los, o que permite `PAGE_COUNT`.
 */
export function paginate(
  template: Template,
  bands: BandInstance[],
  params: Record<string, unknown>,
  variables: Record<string, unknown>,
  measurer: TextMeasurer,
): LayoutDocument {
  const { width, height } = pageDimensions(template);
  const m = template.page.margins;
  const { pageHeader, columnHeader, pageFooter } = template.bands;
  const headerH = pageHeader?.height ?? 0;
  const colH = columnHeader?.height ?? 0;
  const footerH = pageFooter?.height ?? 0;
  const bodyBottom = height - m.bottom - footerH;

  const title = bands[0]?.kind === 'title' ? bands[0] : undefined;
  const body = title ? bands.slice(1) : bands;

  const drafts: DraftPage[] = [];
  let y = 0;
  const newPage = () => {
    const headerTop = drafts.length === 0 ? m.top + (title?.height ?? 0) : m.top;
    const bodyTop = headerTop + headerH + colH;
    drafts.push({ headerTop, bodyTop, placed: [] });
    y = bodyTop;
  };
  newPage();

  for (const inst of body) {
    const page = drafts[drafts.length - 1]!;
    // quebra de página, exceto se a página ainda está vazia (banda maior que a página)
    if (y + inst.height > bodyBottom && y > page.bodyTop) newPage();
    drafts[drafts.length - 1]!.placed.push({ inst, y });
    y += inst.height;
  }

  const total = drafts.length;
  const pages: PageLayout[] = drafts.map((d, i) => {
    const number = i + 1;
    const scope = { F: {}, P: params, V: variables, PAGE_NUMBER: number, PAGE_COUNT: total };
    const items: Item[] = [];
    if (i === 0 && title) items.push(...shift(title.items, m.left, m.top));
    if (pageHeader) {
      items.push(...shift(evaluateBand(template, pageHeader, 'title', scope, measurer).items, m.left, d.headerTop));
    }
    if (columnHeader) {
      items.push(
        ...shift(evaluateBand(template, columnHeader, 'columnHeader', scope, measurer).items, m.left, d.headerTop + headerH),
      );
    }
    for (const p of d.placed) items.push(...shift(p.inst.items, m.left, p.y));
    if (pageFooter) {
      items.push(
        ...shift(evaluateBand(template, pageFooter, 'title', scope, measurer).items, m.left, height - m.bottom - footerH),
      );
    }
    return { number, items };
  });

  return { name: template.name, width, height, pages };
}
