import type { ChartData, ChartSpec } from './chart';

/** Modelo intermediário: tudo já resolvido (expressões avaliadas, texto quebrado). */

export interface ResolvedStyle {
  fontSize: number;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  valign: 'top' | 'middle' | 'bottom';
  color: string;
  background?: string;
  borderColor?: string;
  borderWidth: number;
  padding: number;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Item =
  | (Box & { kind: 'text'; lines: string[]; raw: unknown; format?: 'number' | 'integer' | 'currency' | 'date'; decimals?: number; style: ResolvedStyle })
  | (Box & { kind: 'rect'; style: ResolvedStyle })
  | (Box & { kind: 'line'; color: string; strokeWidth: number })
  | (Box & { kind: 'image'; src: string })
  /** `data` é preenchido quando todas as linhas já passaram (por isso pode estar no título). */
  | (Box & { kind: 'chart'; spec: ChartSpec; data: ChartData });

export type BandKind =
  | 'title'
  | 'columnHeader'
  | 'groupHeader'
  | 'detail'
  | 'groupFooter'
  | 'summary'
  | 'noData';

/** Uma banda já preenchida com dados. Coordenadas relativas ao topo da banda e à margem esquerda. */
export interface BandInstance {
  kind: BandKind;
  group?: string;
  height: number;
  items: Item[];
}

export interface PageLayout {
  number: number;
  /** Coordenadas absolutas na página (já incluem margens). */
  items: Item[];
}

export interface LayoutDocument {
  name: string;
  width: number;
  height: number;
  pages: PageLayout[];
}

export interface GeneratedReport {
  document: LayoutDocument;
  /** Instâncias de banda do corpo (usadas pelo renderer XLSX). */
  bands: BandInstance[];
  /** Cabeçalho de colunas avaliado uma vez (XLSX). */
  columnHeader?: BandInstance;
  rowCount: number;
}
