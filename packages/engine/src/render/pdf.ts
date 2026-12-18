import PDFDocument from 'pdfkit';
import { layoutChart } from '../chart';
import { lineHeight, pdfFontName, PdfKitMeasurer } from '../measure';
import type { Item, LayoutDocument } from '../model';

function decodeImage(src: string): Buffer | undefined {
  const m = /^data:image\/(?:png|jpe?g);base64,(.+)$/i.exec(src);
  return m ? Buffer.from(m[1]!, 'base64') : undefined;
}

function drawItem(doc: PDFKit.PDFDocument, it: Item, measurer: PdfKitMeasurer): void {
  switch (it.kind) {
    case 'rect':
    case 'text': {
      const s = it.style;
      if (s.background || s.borderWidth > 0) {
        doc.save().rect(it.x, it.y, it.width, it.height);
        if (s.background && s.borderWidth > 0) {
          doc.lineWidth(s.borderWidth).fillAndStroke(s.background, s.borderColor ?? '#000000');
        } else if (s.background) doc.fill(s.background);
        else doc.lineWidth(s.borderWidth).stroke(s.borderColor ?? '#000000');
        doc.restore();
      }
      if (it.kind === 'text') {
        const font = { fontSize: s.fontSize, bold: s.bold, italic: s.italic };
        const lh = lineHeight(s.fontSize);
        const textH = it.lines.length * lh;
        let ty = it.y + s.padding;
        if (s.valign === 'middle') ty = it.y + (it.height - textH) / 2;
        else if (s.valign === 'bottom') ty = it.y + it.height - s.padding - textH;
        doc.font(pdfFontName(font)).fontSize(s.fontSize).fillColor(s.color);
        for (const line of it.lines) {
          const w = measurer.widthOf(line, font);
          let tx = it.x + s.padding;
          if (s.align === 'center') tx = it.x + (it.width - w) / 2;
          else if (s.align === 'right') tx = it.x + it.width - s.padding - w;
          doc.text(line, tx, ty + (lh - s.fontSize) / 2, { lineBreak: false });
          ty += lh;
        }
      }
      break;
    }
    case 'line':
      doc.save().lineWidth(it.strokeWidth).strokeColor(it.color)
        .moveTo(it.x, it.y).lineTo(it.x + it.width, it.y + it.height).stroke().restore();
      break;
    case 'chart': {
      doc.save();
      for (const p of layoutChart(it.spec, it.data, it.width, it.height)) {
        const X = (v: number) => it.x + v, Y = (v: number) => it.y + v;
        switch (p.t) {
          case 'rect': doc.rect(X(p.x), Y(p.y), p.w, p.h).fill(p.fill); break;
          case 'line': doc.lineWidth(p.sw).strokeColor(p.stroke).moveTo(X(p.x1), Y(p.y1)).lineTo(X(p.x2), Y(p.y2)).stroke(); break;
          case 'poly': {
            doc.lineWidth(p.sw).lineJoin('round').strokeColor(p.stroke).moveTo(X(p.pts[0]![0]), Y(p.pts[0]![1]));
            for (const [x, y] of p.pts.slice(1)) doc.lineTo(X(x), Y(y));
            doc.stroke(); break;
          }
          case 'circle': doc.circle(X(p.cx), Y(p.cy), p.r).fill(p.fill); break;
          case 'path': doc.save().translate(it.x, it.y).path(p.d).fill(p.fill).restore(); break;
          case 'text': {
            const font = { fontSize: p.size, bold: !!p.bold, italic: false };
            const w = measurer.widthOf(p.s, font);
            const tx = p.anchor === 'middle' ? p.x - w / 2 : p.anchor === 'end' ? p.x - w : p.x;
            doc.font(pdfFontName(font)).fontSize(p.size).fillColor(p.color).text(p.s, X(tx), Y(p.y) - p.size * 0.35, { lineBreak: false });
          }
        }
      }
      doc.restore();
      break;
    }
    case 'image': {
      const buf = decodeImage(it.src);
      if (buf) doc.image(buf, it.x, it.y, { fit: [it.width, it.height] });
      break;
    }
  }
}

export function renderPdf(document: LayoutDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      autoFirstPage: false,
      size: [document.width, document.height],
      margin: 0,
      info: { Title: document.name, Producer: 'Gabarize Reports' },
    });
    const measurer = new PdfKitMeasurer();
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    for (const page of document.pages) {
      doc.addPage({ size: [document.width, document.height], margin: 0 });
      for (const it of page.items) drawItem(doc, it, measurer);
    }
    doc.end();
  });
}
