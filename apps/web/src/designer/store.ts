import { create } from 'zustand';
import * as M from './model';
import type { BandKey, Element, Style, Template } from './model';

export type Selection =
  | { kind: 'none' }
  | { kind: 'element'; id: string }
  | { kind: 'band'; key: BandKey }
  | { kind: 'page' };

export interface ReportMeta {
  reportId: string;
  name: string;
  datasetId: string;
  latestVersion: number | null;
  publishedVersion: number | null;
}

/** Consulta do relatório (faz parte da versão). `datasetName` preenchido = ainda vem de um dataset compartilhado. */
export interface SourceDef { connectionId: string; sql: string; datasetName?: string | null }

export interface GridState {
  show: boolean;
  snap: boolean;
  size: number;
}

const HISTORY_LIMIT = 100;
const COALESCE_MS = 900;

const EMPTY: Template = M.loadTemplate({ schemaVersion: 1, name: 'Novo relatório' });

interface State {
  template: Template;
  savedJson: string;
  source: SourceDef | null;
  savedSourceJson: string;
  past: Template[];
  future: Template[];
  coalesce: { key: string; at: number } | null;
  selection: Selection;
  zoom: number;
  grid: GridState;
  clipboard: Element | null;
  meta: ReportMeta | null;

  load(template: Template, meta: ReportMeta | null, source?: SourceDef | null): void;
  /** Troca a consulta do rascunho (só vira definitivo ao salvar a versão). */
  setSource(source: { connectionId: string; sql: string }): void;
  markSaved(meta?: Partial<ReportMeta>): void;
  /** Aplica uma edição no rascunho. Edições com a mesma `coalesceKey` em sequência viram um único passo do histórico. */
  edit(fn: (draft: Template) => void, coalesceKey?: string): void;
  undo(): void;
  redo(): void;
  select(sel: Selection): void;
  setZoom(z: number): void;
  setGrid(g: Partial<GridState>): void;

  addElement(key: BandKey, el: Element): void;
  patchElement(id: string, patch: Record<string, unknown>, coalesceKey?: string): void;
  patchStyle(id: string, patch: Style): void;
  setBox(id: string, box: Partial<M.Box>, coalesceKey?: string): void;
  deleteSelected(): void;
  duplicateSelected(): void;
  copySelected(): void;
  paste(): void;
  nudge(dx: number, dy: number): void;
}

const clone = <T,>(v: T): T => structuredClone(v);

export const useDesigner = create<State>()((set, get) => ({
  template: EMPTY,
  savedJson: JSON.stringify(EMPTY),
  source: null,
  savedSourceJson: 'null',
  past: [],
  future: [],
  coalesce: null,
  selection: { kind: 'none' },
  zoom: 1.25,
  grid: { show: true, snap: true, size: 5 },
  clipboard: null,
  meta: null,

  load(template, meta, source = null) {
    set({ template, savedJson: JSON.stringify(template), source, savedSourceJson: JSON.stringify(source), past: [], future: [], coalesce: null, selection: { kind: 'none' }, meta });
  },

  markSaved(meta) {
    set((s) => ({ savedJson: JSON.stringify(s.template), savedSourceJson: JSON.stringify(s.source), meta: s.meta && meta ? { ...s.meta, ...meta } : s.meta }));
  },

  setSource(source) {
    set({ source: { connectionId: source.connectionId, sql: source.sql, datasetName: null } });
  },

  edit(fn, coalesceKey) {
    const { template, past, coalesce } = get();
    const next = clone(template);
    fn(next);
    if (JSON.stringify(next) === JSON.stringify(template)) return;
    const now = Date.now();
    const merge = !!coalesceKey && coalesce?.key === coalesceKey && now - coalesce.at < COALESCE_MS;
    set({
      template: next,
      past: merge ? past : [...past, template].slice(-HISTORY_LIMIT),
      future: [],
      coalesce: coalesceKey ? { key: coalesceKey, at: now } : null,
    });
  },

  undo() {
    const { past, template, future } = get();
    if (!past.length) return;
    set({ template: past[past.length - 1]!, past: past.slice(0, -1), future: [template, ...future], coalesce: null });
    reconcileSelection(set, get);
  },

  redo() {
    const { future, template, past } = get();
    if (!future.length) return;
    set({ template: future[0]!, future: future.slice(1), past: [...past, template], coalesce: null });
    reconcileSelection(set, get);
  },

  select: (selection) => set({ selection }),
  setZoom: (zoom) => set({ zoom: Math.min(3, Math.max(0.4, Math.round(zoom * 100) / 100)) }),
  setGrid: (g) => set((s) => ({ grid: { ...s.grid, ...g } })),

  addElement(key, el) {
    get().edit((d) => M.addElement(d, key, el));
    set({ selection: { kind: 'element', id: el.id! } });
  },

  patchElement(id, patch, coalesceKey) {
    get().edit((d) => M.updateElement(d, id, patch), coalesceKey ?? `patch:${id}:${Object.keys(patch).join(',')}`);
  },

  patchStyle(id, patch) {
    get().edit((d) => M.updateElementStyle(d, id, patch), `style:${id}:${Object.keys(patch).join(',')}`);
  },

  setBox(id, box, coalesceKey) {
    const { template, grid } = get();
    const loc = M.locate(template, id);
    if (!loc) return;
    const band = M.getBand(template, loc.key)!;
    const e = loc.element;
    const merged = M.clampBox(
      { x: e.x, y: e.y, width: e.width, height: e.height, ...box },
      band.height,
      M.contentWidth(template),
      e.type === 'line' ? 1 : 2,
    );
    void grid;
    get().edit((d) => M.updateElement(d, id, merged as unknown as Record<string, unknown>), coalesceKey ?? `box:${id}`);
  },

  deleteSelected() {
    const { selection } = get();
    if (selection.kind === 'element') {
      get().edit((d) => M.deleteElement(d, selection.id));
      set({ selection: { kind: 'none' } });
    }
  },

  duplicateSelected() {
    const { selection, template } = get();
    if (selection.kind !== 'element') return;
    const loc = M.locate(template, selection.id);
    if (!loc) return;
    const copy = M.cloneElement(loc.element);
    get().edit((d) => M.addElement(d, loc.key, copy));
    set({ selection: { kind: 'element', id: copy.id! } });
  },

  copySelected() {
    const { selection, template } = get();
    if (selection.kind !== 'element') return;
    const loc = M.locate(template, selection.id);
    if (loc) set({ clipboard: clone(loc.element) });
  },

  paste() {
    const { clipboard, selection, template } = get();
    if (!clipboard) return;
    let key: BandKey | undefined;
    if (selection.kind === 'band') key = selection.key;
    else if (selection.kind === 'element') key = M.locate(template, selection.id)?.key;
    key ??= (M.bandOrder(template).find((b) => b.key === 'detail') ?? M.bandOrder(template)[0])?.key;
    if (!key) return;
    const copy = M.cloneElement(clipboard, 4);
    get().edit((d) => M.addElement(d, key!, copy));
    set({ selection: { kind: 'element', id: copy.id! }, clipboard: copy });
  },

  nudge(dx, dy) {
    const { selection, template } = get();
    if (selection.kind !== 'element') return;
    const loc = M.locate(template, selection.id);
    if (!loc) return;
    get().setBox(selection.id, { x: loc.element.x + dx, y: loc.element.y + dy }, `nudge:${selection.id}`);
  },
}));

/** Depois de desfazer/refazer, a seleção pode apontar para algo que não existe mais. */
function reconcileSelection(set: (p: Partial<State>) => void, get: () => State) {
  const { selection, template } = get();
  if (selection.kind === 'element' && !M.locate(template, selection.id)) set({ selection: { kind: 'none' } });
  if (selection.kind === 'band' && !M.getBand(template, selection.key)) set({ selection: { kind: 'none' } });
}

export const isDirty = (s: Pick<State, 'template' | 'savedJson' | 'source' | 'savedSourceJson'>) =>
  JSON.stringify(s.template) !== s.savedJson || JSON.stringify(s.source) !== s.savedSourceJson;

/** O que enviar como `source` ao salvar: a consulta própria; nada se a versão ainda usa o dataset compartilhado. */
export const sourceToSave = (s: Pick<State, 'source'>) => (s.source && !s.source.datasetName ? { connectionId: s.source.connectionId, sql: s.source.sql } : undefined);
