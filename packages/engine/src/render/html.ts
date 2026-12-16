import { lineHeight } from '../measure';
import type { Item, LayoutDocument } from '../model';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const safeColor = (c?: string) => (c && /^#[0-9a-fA-F]{3,8}$|^[a-zA-Z]+$/.test(c) ? c : undefined);
const safeImage = (s: string) => /^data:image\/(png|jpe?g);base64,[A-Za-z0-9+/=]+$/.test(s);

function itemHtml(it: Item): string {
  const pos = `left:${it.x}pt;top:${it.y}pt;width:${it.width}pt;height:${it.height}pt;`;
  switch (it.kind) {
    case 'rect':
    case 'text': {
      const s = it.style;
      let css = `${pos}box-sizing:border-box;`;
      if (safeColor(s.background)) css += `background:${safeColor(s.background)};`;
      if (s.borderWidth > 0) css += `border:${s.borderWidth}pt solid ${safeColor(s.borderColor) ?? '#000'};`;
      if (it.kind === 'rect') return `<div class="g-item" style="${css}"></div>`;
      const lh = lineHeight(s.fontSize);
      const justify = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[s.valign];
      css +=
        `display:flex;flex-direction:column;justify-content:${justify};padding:${s.padding}pt;` +
        `font-size:${s.fontSize}pt;line-height:${lh}pt;color:${safeColor(s.color) ?? '#000'};` +
        `text-align:${s.align};white-space:pre;overflow:hidden;` +
        (s.bold ? 'font-weight:bold;' : '') +
        (s.italic ? 'font-style:italic;' : '');
      return `<div class="g-item" style="${css}">${it.lines.map(esc).join('\n')}</div>`;
    }
    case 'line':
      return (
        `<svg class="g-item" style="${pos}overflow:visible" viewBox="0 0 ${it.width} ${it.height}">` +
        `<line x1="0" y1="0" x2="${it.width}" y2="${it.height}" stroke="${safeColor(it.color) ?? '#000'}" stroke-width="${it.strokeWidth}"/></svg>`
      );
    case 'image':
      return safeImage(it.src) ? `<img class="g-item" style="${pos}" src="${it.src}" alt="">` : '';
  }
}

/** Gera um fragmento HTML com uma <section> por página (para o viewer). */
export function renderHtmlFragment(doc: LayoutDocument): string {
  return doc.pages
    .map(
      (p) =>
        `<section class="g-page" data-page="${p.number}" style="width:${doc.width}pt;height:${doc.height}pt">` +
        p.items.map(itemHtml).join('') +
        `</section>`,
    )
    .join('\n');
}

export const PAGE_CSS = `
.g-page{position:relative;background:#fff;margin:12px auto;box-shadow:0 1px 4px rgba(0,0,0,.25);overflow:hidden;font-family:Helvetica,Arial,sans-serif}
.g-item{position:absolute}
@media print{.g-page{margin:0;box-shadow:none;page-break-after:always}}
`;

/** Documento HTML completo e autocontido. */
export function renderHtml(doc: LayoutDocument): string {
  return (
    `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(doc.name)}</title>` +
    `<style>body{background:#e5e7eb;margin:0}${PAGE_CSS}</style></head><body>${renderHtmlFragment(doc)}</body></html>`
  );
}
