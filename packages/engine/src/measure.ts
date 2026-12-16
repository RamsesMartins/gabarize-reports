import PDFDocument from 'pdfkit';

export interface FontSpec {
  fontSize: number;
  bold: boolean;
  italic: boolean;
}

/** Mede texto. Abstraído para permitir outra implementação no navegador (designer). */
export interface TextMeasurer {
  widthOf(text: string, font: FontSpec): number;
}

export const LINE_HEIGHT_FACTOR = 1.2;

export function lineHeight(fontSize: number): number {
  return fontSize * LINE_HEIGHT_FACTOR;
}

export function pdfFontName(f: Pick<FontSpec, 'bold' | 'italic'>): string {
  if (f.bold && f.italic) return 'Helvetica-BoldOblique';
  if (f.bold) return 'Helvetica-Bold';
  if (f.italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

/** Usa as métricas AFM das fontes padrão do PDF (Helvetica) — determinístico, sem arquivos de fonte. */
export class PdfKitMeasurer implements TextMeasurer {
  private doc = new PDFDocument({ autoFirstPage: false });
  widthOf(text: string, font: FontSpec): number {
    return this.doc.font(pdfFontName(font)).fontSize(font.fontSize).widthOfString(text);
  }
}

let shared: TextMeasurer | undefined;
export function defaultMeasurer(): TextMeasurer {
  return (shared ??= new PdfKitMeasurer());
}

/** Quebra o texto em linhas que cabem em `maxWidth`. Respeita `\n` e quebra palavras gigantes. */
export function wrapText(text: string, maxWidth: number, font: FontSpec, m: TextMeasurer): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    if (paragraph === '') {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of paragraph.split(' ')) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (m.widthOf(candidate, font) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line !== '') out.push(line);
      // palavra maior que a largura: quebra por caractere
      let rest = word;
      while (m.widthOf(rest, font) > maxWidth && rest.length > 1) {
        let n = rest.length - 1;
        while (n > 1 && m.widthOf(rest.slice(0, n), font) > maxWidth) n--;
        out.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}
