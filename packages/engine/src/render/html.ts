import { layoutChart, type Prim } from '../chart';
import { lineHeight } from '../measure';
import type { Item, LayoutDocument } from '../model';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const safeColor = (c?: string) => (c && /^#[0-9a-fA-F]{3,8}$|^[a-zA-Z]+$/.test(c) ? c : undefined);
const safeImage = (s: string) => /^data:image\/(png|jpe?g);base64,[A-Za-z0-9+/=]+$/.test(s);

const n2 = (v: number) => Math.round(v * 100) / 100;
function primSvg(p: Prim): string {
  switch (p.t) {
    case 'rect': return `<rect x="${n2(p.x)}" y="${n2(p.y)}" width="${n2(p.w)}" height="${n2(p.h)}" fill="${safeColor(p.fill) ?? '#000'}"/>`;
    case 'line': return `<line x1="${n2(p.x1)}" y1="${n2(p.y1)}" x2="${n2(p.x2)}" y2="${n2(p.y2)}" stroke="${safeColor(p.stroke) ?? '#000'}" stroke-width="${p.sw}"/>`;
    case 'poly': return `<polyline points="${p.pts.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ')}" fill="none" stroke="${safeColor(p.stroke) ?? '#000'}" stroke-width="${p.sw}" stroke-linejoin="round"/>`;
    case 'circle': return `<circle cx="${n2(p.cx)}" cy="${n2(p.cy)}" r="${p.r}" fill="${safeColor(p.fill) ?? '#000'}"/>`;
    case 'path': return `<path d="${p.d.replace(/[^MLAZ0-9 .\-]/g, '')}" fill="${safeColor(p.fill) ?? '#000'}"/>`;
    case 'text': return `<text x="${n2(p.x)}" y="${n2(p.y)}" font-size="${p.size}" text-anchor="${p.anchor}" dominant-baseline="middle" fill="${safeColor(p.color) ?? '#000'}"${p.bold ? ' font-weight="bold"' : ''}>${esc(p.s)}</text>`;
  }
}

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
    case 'chart':
      return (
        `<svg class="g-item" style="left:${it.x}pt;top:${it.y}pt;width:${it.width}pt;height:${it.height}pt" viewBox="0 0 ${it.width} ${it.height}" font-family="Helvetica,Arial,sans-serif" role="img" aria-label="${esc(it.spec.title ?? 'Gráfico')}">` +
        layoutChart(it.spec, it.data, it.width, it.height).map(primSvg).join('') + `</svg>`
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
