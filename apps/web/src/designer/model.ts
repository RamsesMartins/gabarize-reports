import { PAGE_SIZES, TemplateSchema, type Band, type Element, type Style, type Template } from '@gabarize/engine/schema';
import { compileExpression, parseInterpolation } from '@gabarize/engine/expression';
import { validateTemplate } from '@gabarize/engine/validate';

export type { Band, Element, Style, Template };
export type TextEl = Extract<Element, { type: 'text' }>;

// ───────────────────────── bandas ─────────────────────────

export const FIXED_BANDS = ['title', 'pageHeader', 'columnHeader', 'detail', 'pageFooter', 'summary', 'noData'] as const;
export type FixedBand = (typeof FIXED_BANDS)[number];
export type BandKey = FixedBand | `group:${string}:header` | `group:${string}:footer`;

export const BAND_LABELS: Record<FixedBand, string> = {
  title: 'Título',
  pageHeader: 'Cabeçalho da página',
  columnHeader: 'Cabeçalho das colunas',
  detail: 'Detalhe (1× por linha)',
  pageFooter: 'Rodapé da página',
  summary: 'Resumo (fim do relatório)',
  noData: 'Sem dados',
};

export const BAND_HINTS: Record<FixedBand, string> = {
  title: 'Aparece uma vez, no início da primeira página.',
  pageHeader: 'Repete no topo de toda página.',
  columnHeader: 'Títulos das colunas; repete em toda página.',
  detail: 'Repete uma vez para cada linha do resultado.',
  pageFooter: 'Repete no rodapé de toda página (use PAGE_NUMBER / PAGE_COUNT).',
  summary: 'Totais finais, após a última linha.',
  noData: 'Mostrada no lugar do relatório quando a consulta não retorna linhas.',
};

export const DEFAULT_BAND_HEIGHT: Record<FixedBand, number> = {
  title: 50, pageHeader: 30, columnHeader: 22, detail: 18, pageFooter: 24, summary: 40, noData: 30,
};

export function groupKey(name: string, part: 'header' | 'footer'): BandKey {
  return `group:${name}:${part}`;
}

export function parseGroupKey(key: string): { group: string; part: 'header' | 'footer' } | null {
  const m = /^group:(.+):(header|footer)$/.exec(key);
  return m ? { group: m[1]!, part: m[2] as 'header' | 'footer' } : null;
}

export function getBand(t: Template, key: BandKey): Band | undefined {
  const g = parseGroupKey(key);
  if (g) return t.groups.find((x) => x.name === g.group)?.[g.part];
  return t.bands[key as FixedBand];
}

/** Grava (ou remove, com `undefined`) uma banda diretamente no rascunho. */
export function setBand(draft: Template, key: BandKey, band: Band | undefined): void {
  const g = parseGroupKey(key);
  if (g) {
    const grp = draft.groups.find((x) => x.name === g.group);
    if (grp) grp[g.part] = band;
  } else {
    draft.bands[key as FixedBand] = band;
  }
}

export interface BandEntry {
  key: BandKey;
  label: string;
  hint: string;
  band: Band;
}

/** Bandas existentes na ordem em que aparecem no relatório. */
export function bandOrder(t: Template): BandEntry[] {
  const out: BandEntry[] = [];
  const add = (key: BandKey, label: string, hint: string) => {
    const band = getBand(t, key);
    if (band) out.push({ key, label, hint, band });
  };
  for (const k of ['title', 'pageHeader', 'columnHeader'] as const) add(k, BAND_LABELS[k], BAND_HINTS[k]);
  for (const g of t.groups) add(groupKey(g.name, 'header'), `Grupo "${g.name}" — início`, `Aparece a cada nova quebra de ${g.expression}.`);
  add('detail', BAND_LABELS.detail, BAND_HINTS.detail);
  for (const g of [...t.groups].reverse()) add(groupKey(g.name, 'footer'), `Grupo "${g.name}" — fim`, 'Subtotais do grupo.');
  for (const k of ['summary', 'pageFooter', 'noData'] as const) add(k, BAND_LABELS[k], BAND_HINTS[k]);
  return out;
}

export function missingFixedBands(t: Template): FixedBand[] {
  return FIXED_BANDS.filter((k) => !t.bands[k]);
}

export function addBand(draft: Template, key: BandKey): void {
  const g = parseGroupKey(key);
  const height = g ? 22 : DEFAULT_BAND_HEIGHT[key as FixedBand];
  setBand(draft, key, { height, elements: [] });
}

export function removeBand(draft: Template, key: BandKey): void {
  setBand(draft, key, undefined);
}

export function setBandHeight(draft: Template, key: BandKey, height: number): void {
  const b = getBand(draft, key);
  if (b) b.height = Math.max(4, Math.round(height * 10) / 10);
}

// ───────────────────────── página ─────────────────────────

export function pageSize(t: Template): { width: number; height: number } {
  const [w, h] = PAGE_SIZES[t.page.size]!;
  return t.page.orientation === 'landscape' ? { width: h, height: w } : { width: w, height: h };
}

export function contentWidth(t: Template): number {
  const m = t.page.margins;
  return Math.round((pageSize(t).width - m.left - m.right) * 100) / 100;
}

// ───────────────────────── elementos ─────────────────────────

let counter = 0;
export function newId(): string {
  counter++;
  return `el_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** Garante `id` em todos os elementos (o schema aceita ids opcionais; a seleção depende deles). */
export function ensureIds(t: Template): Template {
  const each = (b?: Band) => b?.elements.forEach((e) => { e.id ??= newId(); });
  Object.values(t.bands).forEach(each);
  t.groups.forEach((g) => { each(g.header); each(g.footer); });
  return t;
}

/** Normaliza (aplica defaults do schema) e garante ids. Lança se o JSON não for um template. */
export function loadTemplate(raw: unknown): Template {
  return ensureIds(TemplateSchema.parse(raw));
}

export function allBandKeys(t: Template): BandKey[] {
  return bandOrder(t).map((b) => b.key);
}

export interface Located {
  key: BandKey;
  index: number;
  element: Element;
}

export function locate(t: Template, id: string): Located | undefined {
  for (const key of allBandKeys(t)) {
    const band = getBand(t, key)!;
    const index = band.elements.findIndex((e) => e.id === id);
    if (index >= 0) return { key, index, element: band.elements[index]! };
  }
  return undefined;
}

export type ElementKind = 'text' | 'rect' | 'line' | 'image' | 'chart' | 'crosstab';

export function makeElement(kind: ElementKind, at: { x: number; y: number }, extra: Partial<Element> = {}): Element {
  const base = { id: newId(), x: Math.max(0, at.x), y: Math.max(0, at.y) };
  switch (kind) {
    case 'text':
      return { type: 'text', ...base, width: 120, height: 16, text: 'Texto', stretch: false, ...extra } as Element;
    case 'rect':
      return { type: 'rect', ...base, width: 100, height: 40, style: { borderColor: '#374151', borderWidth: 0.75 }, ...extra } as Element;
    case 'line':
      return { type: 'line', ...base, width: 150, height: 0, color: '#000000', strokeWidth: 0.5, ...extra } as Element;
    case 'image':
      return { type: 'image', ...base, width: 80, height: 50, src: '', ...extra } as Element;
    case 'crosstab':
      return { type: 'crosstab', ...base, width: 480, height: 40, rowField: 'F.campo', columnField: 'F.campo', aggregate: 'sum', sortRows: 'none', rowLimit: 100, columnLimit: 8, showTotals: true, decimals: 0, rowHeight: 16, fontSize: 9, ...extra } as Element;
    case 'chart':
      return { type: 'chart', ...base, width: 360, height: 170, chartType: 'bar', category: 'F.campo', aggregate: 'sum', sort: 'none', limit: 12, showValues: false, legend: true, decimals: 0, ...extra } as Element;
  }
}

/** Texto já ligado a um campo do dataset, com o formato certo para o tipo. */
export function fieldElement(field: { name: string; type: string }, at: { x: number; y: number }): Element {
  const format = field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : undefined;
  return makeElement('text', at, {
    text: `{{ F.${field.name} }}`,
    width: field.type === 'number' ? 80 : 120,
    ...(format ? { format } : {}),
    ...(field.type === 'number' ? { style: { align: 'right' as const } } : {}),
  } as Partial<Element>);
}

export function snapValue(v: number, size: number, on: boolean): number {
  const r = on && size > 0 ? Math.round(v / size) * size : Math.round(v * 10) / 10;
  return Math.round(r * 100) / 100;
}

export interface Box { x: number; y: number; width: number; height: number }

/** Mantém o elemento dentro da banda. Linhas podem ter altura 0. */
export function clampBox(b: Box, bandHeight: number, maxWidth: number, minSize = 2): Box {
  // o schema exige largura > 0, mesmo para linhas
  const width = Math.min(Math.max(b.width, Math.max(minSize, 0.1)), maxWidth);
  const height = Math.max(b.height, 0);
  return {
    width,
    height,
    x: Math.min(Math.max(b.x, 0), Math.max(0, maxWidth - width)),
    y: Math.min(Math.max(b.y, 0), Math.max(0, bandHeight - Math.min(height, bandHeight))),
  };
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * Redimensiona pela alça: só as bordas que se movem são ajustadas à grade, e o elemento nunca fica
 * menor que o mínimo (a borda que se move para ao encontrar a oposta).
 */
export function resizeBox(start: Box, handle: Handle, dx: number, dy: number, grid: { on: boolean; size: number }, min = { w: 4, h: 4 }): Box {
  let left = start.x, right = start.x + start.width, top = start.y, bottom = start.y + start.height;
  if (handle.includes('w')) left = snapValue(left + dx, grid.size, grid.on);
  if (handle.includes('e')) right = snapValue(right + dx, grid.size, grid.on);
  if (handle.includes('n')) top = snapValue(top + dy, grid.size, grid.on);
  if (handle.includes('s')) bottom = snapValue(bottom + dy, grid.size, grid.on);
  if (right - left < min.w) { if (handle.includes('w')) left = right - min.w; else right = left + min.w; }
  if (bottom - top < min.h) { if (handle.includes('n')) top = bottom - min.h; else bottom = top + min.h; }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function addElement(draft: Template, key: BandKey, el: Element): void {
  getBand(draft, key)?.elements.push(el);
}

export function updateElement(draft: Template, id: string, patch: Record<string, unknown>): void {
  const loc = locate(draft, id);
  if (!loc) return;
  Object.assign(loc.element, patch);
}

export function updateElementStyle(draft: Template, id: string, patch: Style): void {
  const loc = locate(draft, id);
  if (!loc || loc.element.type === 'line' || loc.element.type === 'image' || loc.element.type === 'chart' || loc.element.type === 'crosstab') return;
  const next = { ...(loc.element.style ?? {}), ...patch } as Record<string, unknown>;
  for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === '') delete next[k];
  loc.element.style = next as Style;
}

export function deleteElement(draft: Template, id: string): void {
  const loc = locate(draft, id);
  if (loc) getBand(draft, loc.key)!.elements.splice(loc.index, 1);
}

export function moveElementToBand(draft: Template, id: string, to: BandKey): void {
  const loc = locate(draft, id);
  const dest = getBand(draft, to);
  if (!loc || !dest || loc.key === to) return;
  getBand(draft, loc.key)!.elements.splice(loc.index, 1);
  loc.element.y = Math.min(loc.element.y, Math.max(0, dest.height - 4));
  dest.elements.push(loc.element);
}

/** Traz para frente / envia para trás (a ordem do array é a ordem de desenho). */
export function reorderElement(draft: Template, id: string, dir: 'front' | 'back'): void {
  const loc = locate(draft, id);
  if (!loc) return;
  const els = getBand(draft, loc.key)!.elements;
  els.splice(loc.index, 1);
  if (dir === 'front') els.push(loc.element);
  else els.unshift(loc.element);
}

export function cloneElement(el: Element, offset = 8): Element {
  const copy = structuredClone(el);
  copy.id = newId();
  copy.x += offset;
  copy.y += offset;
  return copy;
}

// ───────────────────────── grupos, parâmetros, variáveis ─────────────────────────

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const isIdentifier = (s: string) => IDENT.test(s);

export function uniqueName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  let i = 2;
  while (taken.includes(`${base}${i}`)) i++;
  return `${base}${i}`;
}

export function addGroup(draft: Template, expression: string, name?: string): string {
  const n = uniqueName(name && isIdentifier(name) ? name : 'grupo', draft.groups.map((g) => g.name));
  draft.groups.push({ name: n, expression, header: { height: 22, elements: [] }, footer: { height: 22, elements: [] } });
  return n;
}

export function removeGroup(draft: Template, name: string): void {
  draft.groups = draft.groups.filter((g) => g.name !== name);
  for (const v of draft.variables) {
    if (v.resetGroup === name) { v.resetType = 'report'; delete v.resetGroup; }
  }
}

/** Renomeia o grupo mantendo as variáveis que o referenciam. As expressões que citam o nome não existem (grupos não são citados em expressões). */
export function renameGroup(draft: Template, from: string, to: string): boolean {
  if (!isIdentifier(to) || (to !== from && draft.groups.some((g) => g.name === to))) return false;
  const g = draft.groups.find((x) => x.name === from);
  if (!g) return false;
  g.name = to;
  for (const v of draft.variables) if (v.resetGroup === from) v.resetGroup = to;
  return true;
}

export function addParameter(draft: Template): string {
  const name = uniqueName('parametro', draft.parameters.map((p) => p.name));
  draft.parameters.push({ name, type: 'string', required: false });
  return name;
}

/** Palpite pelo nome: `inicio`, `fim`, `data_venda`, `dt_corte`... são datas. O TI ajusta no painel de parâmetros se errar. */
const DATE_NAME = /^(inicio|fim|ini|data|dt)(_|$)|(_|^)(data|dt|inicio|fim)$/i;
export const guessParamType = (name: string): 'date' | 'string' => (DATE_NAME.test(name) ? 'date' : 'string');

/**
 * Aplica ao template o resultado de uma consulta nova: os campos passam a ser os da consulta e cada `$P{x}` do SQL
 * ganha um parâmetro (se ainda não existir). Nunca apaga parâmetros nem expressões do usuário. Devolve o que mudou.
 */
export function applySource(draft: Template, fields: { name: string; type: Template['fields'][number]['type'] }[], paramNames: string[]) {
  const had = new Set(draft.fields.map((f) => f.name));
  const now = new Set(fields.map((f) => f.name));
  draft.fields = fields.filter((f) => isIdentifier(f.name)).map((f) => ({ name: f.name, type: f.type }));
  const declared = new Set(draft.parameters.map((p) => p.name));
  const addedParams = paramNames.filter((n) => !declared.has(n) && isIdentifier(n));
  for (const n of addedParams) draft.parameters.push({ name: n, type: guessParamType(n), required: true });
  return { addedParams, removedFields: [...had].filter((n) => !now.has(n)), addedFields: [...now].filter((n) => !had.has(n)) };
}

const isIntegerDb = (t?: string) => !!t && /^((tiny|small|medium|big)?int(eger)?[0-9]*|int[248]|(big|small)?serial)(\s|\(|$)/i.test(t.trim());

/**
 * Monta o cabeçalho de colunas e o detalhe com os campos (até 8), mas só se as duas bandas ainda estiverem vazias:
 * nunca mexe num layout que a pessoa já desenhou. Devolve se aplicou.
 */
export function autoLayout(draft: Template, dbTypes: Record<string, string | undefined> = {}): boolean {
  const empty = (b?: Band) => !b || b.elements.length === 0;
  const cols = draft.fields.slice(0, 8);
  if (!cols.length || !empty(draft.bands.columnHeader) || !empty(draft.bands.detail)) return false;
  const total = contentWidth(draft);
  const w = Math.floor((total / cols.length) * 100) / 100;
  if (!draft.styles.th) draft.styles.th = { bold: true, background: '#1f2937', color: '#ffffff', padding: 4, valign: 'middle' };
  draft.bands.columnHeader = {
    height: 20,
    elements: cols.map((f, i) => ({ type: 'text' as const, x: i * w, y: 0, width: w, height: 20, text: f.name, styleRef: 'th', ...(f.type === 'number' ? { style: { align: 'right' as const } } : {}) })),
  } as Band;
  draft.bands.detail = {
    height: 16,
    elements: cols.map((f, i) => ({
      type: 'text' as const, x: i * w, y: 0, width: w, height: 16, stretch: true, text: `{{ F.${f.name} }}`,
      ...(f.type === 'number' ? { format: isIntegerDb(dbTypes[f.name]) ? ('integer' as const) : ('number' as const), style: { align: 'right' as const } } : f.type === 'date' ? { format: 'date' as const } : {}),
    })),
  } as Band;
  if (cols.length > 5 && draft.page.orientation === 'portrait') draft.page.orientation = 'landscape';
  return true;
}

export function addVariable(draft: Template): string {
  const name = uniqueName('total', draft.variables.map((v) => v.name));
  draft.variables.push({ name, calculation: 'sum', expression: '', resetType: 'report' });
  return name;
}

/** Renomear um parâmetro/variável/grupo não reescreve expressões já escritas: avisamos quem usava o nome antigo. */
export function usagesOf(t: Template, prefix: 'F' | 'P' | 'V', name: string): string[] {
  const re = new RegExp(`\\b${prefix}\\.${name}\\b`);
  return collectExpressions(t).filter((e) => re.test(e.src)).map((e) => e.path);
}

export function styleNames(t: Template): string[] {
  return Object.keys(t.styles);
}

export function usagesOfStyle(t: Template, name: string): number {
  let n = 0;
  const each = (b?: Band) => b?.elements.forEach((e) => { if (e.type === 'text' && e.styleRef === name) n++; });
  Object.values(t.bands).forEach(each);
  t.groups.forEach((g) => { each(g.header); each(g.footer); });
  return n;
}

/** Renomeia o estilo e atualiza os elementos que o usam. */
export function renameStyle(draft: Template, from: string, to: string): void {
  if (!draft.styles[from] || draft.styles[to]) return;
  draft.styles[to] = draft.styles[from]!;
  delete draft.styles[from];
  const each = (b?: Band) => b?.elements.forEach((e) => { if (e.type === 'text' && e.styleRef === from) e.styleRef = to; });
  Object.values(draft.bands).forEach(each);
  draft.groups.forEach((g) => { each(g.header); each(g.footer); });
}

/** Remove o estilo; elementos que o usavam deixam de referenciá-lo (o aspecto some, o relatório continua válido). */
export function removeStyle(draft: Template, name: string): void {
  delete draft.styles[name];
  const each = (b?: Band) => b?.elements.forEach((e) => { if (e.type === 'text' && e.styleRef === name) delete e.styleRef; });
  Object.values(draft.bands).forEach(each);
  draft.groups.forEach((g) => { each(g.header); each(g.footer); });
}

// ───────────────────────── expressões e diagnóstico ─────────────────────────

export interface ExprRef {
  path: string;
  src: string;
  /** true = texto com `{{ }}`; false = expressão pura */
  interpolated: boolean;
}

export function collectExpressions(t: Template): ExprRef[] {
  const out: ExprRef[] = [];
  const band = (path: string, b?: Band) =>
    b?.elements.forEach((el, i) => {
      if (el.printWhen) out.push({ path: `${path}.elements.${i}.printWhen`, src: el.printWhen, interpolated: false });
      if (el.type === 'text') out.push({ path: `${path}.elements.${i}.text`, src: el.text, interpolated: true });
      if (el.type === 'image') out.push({ path: `${path}.elements.${i}.src`, src: el.src, interpolated: true });
      if (el.type === 'crosstab') {
        out.push({ path: `${path}.elements.${i}.rowField`, src: el.rowField, interpolated: false });
        out.push({ path: `${path}.elements.${i}.columnField`, src: el.columnField, interpolated: false });
        if (el.value) out.push({ path: `${path}.elements.${i}.value`, src: el.value, interpolated: false });
      }
      if (el.type === 'chart') {
        out.push({ path: `${path}.elements.${i}.category`, src: el.category, interpolated: false });
        if (el.value) out.push({ path: `${path}.elements.${i}.value`, src: el.value, interpolated: false });
        if (el.series) out.push({ path: `${path}.elements.${i}.series`, src: el.series, interpolated: false });
      }
    });
  for (const [k, b] of Object.entries(t.bands)) band(`bands.${k}`, b);
  t.groups.forEach((g, i) => {
    out.push({ path: `groups.${i}.expression`, src: g.expression, interpolated: false });
    band(`groups.${i}.header`, g.header);
    band(`groups.${i}.footer`, g.footer);
  });
  t.variables.forEach((v, i) => v.expression && out.push({ path: `variables.${i}.expression`, src: v.expression, interpolated: false }));
  return out;
}

export interface Issue {
  path: string;
  message: string;
  level: 'error' | 'warning';
}

const stripStrings = (s: string) => s.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');

/** Erros reais (os mesmos do servidor) + avisos de referências a campos/parâmetros/variáveis inexistentes. */
export function analyze(t: Template): Issue[] {
  const issues: Issue[] = validateTemplate(t).issues.map((i) => ({ ...i, level: 'error' as const }));
  const fields = new Set(t.fields.map((f) => f.name));
  const params = new Set(t.parameters.map((p) => p.name));
  const vars = new Set(t.variables.map((v) => v.name));
  const errored = new Set(issues.map((i) => i.path));

  for (const e of collectExpressions(t)) {
    if (errored.has(e.path)) continue;
    const code = e.interpolated ? [...e.src.matchAll(/\{\{([\s\S]+?)\}\}/g)].map((m) => m[1]!).join(' ; ') : e.src;
    const clean = stripStrings(code);
    const check = (prefix: 'F' | 'P' | 'V', known: Set<string>, what: string) => {
      for (const m of clean.matchAll(new RegExp(`\\b${prefix}\\.([A-Za-z_][A-Za-z0-9_]*)`, 'g'))) {
        if (!known.has(m[1]!)) issues.push({ path: e.path, level: 'warning', message: `${what} "${m[1]}" não existe` });
      }
    };
    check('F', fields, 'Campo');
    check('P', params, 'Parâmetro');
    check('V', vars, 'Variável');
  }

  const w = contentWidth(t);
  for (const entry of bandOrder(t)) {
    entry.band.elements.forEach((el, i) => {
      const path = bandPath(t, entry.key) + `.elements.${i}`;
      if (el.x + el.width > w + 0.5) issues.push({ path, level: 'warning', message: `Elemento ultrapassa a largura útil da página (${w} pt)` });
      if (el.type !== 'line' && el.y + el.height > entry.band.height + 0.5 && !(el.type === 'text' && el.stretch)) {
        issues.push({ path, level: 'warning', message: 'Elemento ultrapassa a altura da banda' });
      }
    });
  }
  return issues;
}

export function bandPath(t: Template, key: BandKey): string {
  const g = parseGroupKey(key);
  if (!g) return `bands.${key}`;
  return `groups.${t.groups.findIndex((x) => x.name === g.group)}.${g.part}`;
}

export interface IssueTarget {
  band?: BandKey;
  elementId?: string;
  section?: 'groups' | 'variables' | 'parameters';
  index?: number;
}

/** Descobre o que selecionar na tela para um caminho de erro (`bands.detail.elements.0.text`). */
export function issueTarget(t: Template, path: string): IssueTarget {
  let m = /^bands\.(\w+)\.elements\.(\d+)/.exec(path);
  if (m) return { band: m[1] as BandKey, elementId: t.bands[m[1] as FixedBand]?.elements[Number(m[2])]?.id };
  m = /^groups\.(\d+)\.(header|footer)\.elements\.(\d+)/.exec(path);
  if (m) {
    const g = t.groups[Number(m[1])];
    return g ? { band: groupKey(g.name, m[2] as 'header' | 'footer'), elementId: g[m[2] as 'header' | 'footer']?.elements[Number(m[3])]?.id } : {};
  }
  m = /^groups\.(\d+)/.exec(path);
  if (m) return { section: 'groups', index: Number(m[1]) };
  m = /^variables\.(\d+)/.exec(path);
  if (m) return { section: 'variables', index: Number(m[1]) };
  return {};
}

// ───────────────────────── autocompletar ─────────────────────────

export interface Suggestion {
  label: string;
  kind: 'field' | 'param' | 'variable' | 'builtin' | 'function';
  detail?: string;
  /** texto inserido (padrão: label) */
  insert?: string;
}

export const FUNCTION_DOCS: { name: string; sig: string; doc: string }[] = [
  { name: 'fmtNumber', sig: 'fmtNumber(valor, casas = 2)', doc: 'Número no padrão pt-BR: 1.234,50' },
  { name: 'fmtCurrency', sig: "fmtCurrency(valor, moeda = 'BRL')", doc: 'Moeda: R$ 1.234,50' },
  { name: 'fmtDate', sig: "fmtDate(valor, padrão = 'dd/MM/yyyy')", doc: 'Data. Tokens: yyyy MM dd HH mm ss' },
  { name: 'upper', sig: 'upper(texto)', doc: 'Maiúsculas' },
  { name: 'lower', sig: 'lower(texto)', doc: 'Minúsculas' },
  { name: 'trim', sig: 'trim(texto)', doc: 'Remove espaços nas pontas' },
  { name: 'substr', sig: 'substr(texto, início, tamanho?)', doc: 'Parte do texto' },
  { name: 'len', sig: 'len(texto)', doc: 'Tamanho do texto' },
  { name: 'coalesce', sig: 'coalesce(a, b, ...)', doc: 'Primeiro valor não vazio' },
  { name: 'round', sig: 'round(valor, casas = 0)', doc: 'Arredonda' },
  { name: 'abs', sig: 'abs(valor)', doc: 'Valor absoluto' },
  { name: 'now', sig: 'now()', doc: 'Data e hora atuais' },
];

export const BUILTINS: { name: string; doc: string }[] = [
  { name: 'PAGE_NUMBER', doc: 'Número da página atual' },
  { name: 'PAGE_COUNT', doc: 'Total de páginas' },
  { name: 'ROW_NUMBER', doc: 'Número da linha (a partir de 1)' },
];

export function suggestions(t: Template): Suggestion[] {
  return [
    ...t.fields.map((f): Suggestion => ({ label: `F.${f.name}`, kind: 'field', detail: f.type })),
    ...t.parameters.map((p): Suggestion => ({ label: `P.${p.name}`, kind: 'param', detail: p.type })),
    ...t.variables.map((v): Suggestion => ({ label: `V.${v.name}`, kind: 'variable', detail: v.calculation })),
    ...BUILTINS.map((b): Suggestion => ({ label: b.name, kind: 'builtin', detail: b.doc })),
    ...FUNCTION_DOCS.map((f): Suggestion => ({ label: f.name, kind: 'function', detail: f.sig, insert: `${f.name}(` })),
  ];
}

/** Erro de sintaxe de uma expressão (para o editor sublinhar), ou null se estiver ok. */
export function expressionError(src: string, interpolated: boolean): { message: string; from: number; to: number }[] {
  const errs: { message: string; from: number; to: number }[] = [];
  const check = (code: string, offset: number) => {
    try { compileExpression(code); } catch (e) {
      errs.push({ message: (e as Error).message.replace(/ em ".*"$/s, ''), from: offset, to: offset + Math.max(1, code.length) });
    }
  };
  if (!interpolated) {
    if (src.trim()) check(src, 0);
    return errs;
  }
  try { parseInterpolation(src); } catch {
    for (const m of src.matchAll(/\{\{([\s\S]+?)\}\}/g)) check(m[1]!.trim(), m.index! + 2);
  }
  if ((src.match(/\{\{/g)?.length ?? 0) !== (src.match(/\}\}/g)?.length ?? 0)) {
    errs.push({ message: 'Chaves {{ }} desbalanceadas', from: 0, to: src.length });
  }
  return errs;
}
