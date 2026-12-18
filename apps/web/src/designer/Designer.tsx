import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError, errorText, type ReportRow } from '../api';
import { Icon } from '../components/Icon';
import { useConfirm, useToast } from '../components/feedback';
import { Canvas, DND_TYPE, type DndPayload } from './Canvas';
import { DataPanel } from './DataPanel';
import * as M from './model';
import { PreviewModal } from './PreviewModal';
import { SourceModal, type AppliedSource } from './SourceModal';
import { Properties } from './Properties';
import { isDirty, sourceToSave, useDesigner, type SourceDef } from './store';
import { Modal } from './ui';
import { VersionsModal } from './VersionsModal';

const TOOLS: { tool: M.ElementKind; label: string; icon: string }[] = [
  { tool: 'text', label: 'Texto', icon: 'T' },
  { tool: 'rect', label: 'Retângulo', icon: '▭' },
  { tool: 'line', label: 'Linha', icon: '／' },
  { tool: 'image', label: 'Imagem', icon: '🖼' },
];

export function Designer() {
  const { id } = useParams();
  const [loadError, setLoadError] = useState('');
  const [ready, setReady] = useState(false);

  const open = useCallback(async (version?: number) => {
    const report = await api.get<ReportRow>(`/reports/${id}`);
    const v = version ?? report.latestVersion ?? 1;
    const ver = await api.get<{ template: unknown; source: SourceDef }>(`/reports/${id}/versions/${v}`);
    useDesigner.getState().load(M.loadTemplate(ver.template), {
      reportId: report.id, name: report.name, datasetId: report.datasetId, latestVersion: report.latestVersion, publishedVersion: report.publishedVersion,
    }, ver.source);
    setReady(true);
  }, [id]);

  useEffect(() => { open().catch((e) => setLoadError(errorText(e))); }, [open]);

  if (loadError) return <div className="center"><div className="alert error">{loadError}</div><Link to="/reports">← Relatórios</Link></div>;
  if (!ready) return <div className="center muted">Carregando designer…</div>;
  return <Workspace reload={open} />;
}

function Workspace({ reload }: { reload(version?: number): Promise<void> }) {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const globalToast = useToast();
  const askLeave = () => confirm({ title: 'Sair sem salvar?', message: 'Há alterações que ainda não foram salvas e serão perdidas.', confirmLabel: 'Sair sem salvar', cancelLabel: 'Continuar editando', danger: true });
  const meta = useDesigner((s) => s.meta)!;
  const template = useDesigner((s) => s.template);
  const dirty = useDesigner(isDirty);
  const zoom = useDesigner((s) => s.zoom);
  const grid = useDesigner((s) => s.grid);
  const canUndo = useDesigner((s) => s.past.length > 0);
  const canRedo = useDesigner((s) => s.future.length > 0);
  const [modal, setModal] = useState<null | 'preview' | 'versions' | 'save' | 'issues' | 'source'>(null);
  const source = useDesigner((s) => s.source);
  const hasSource = !!source?.sql.trim();

  // relatório sem consulta ainda: abre direto a definição da fonte de dados
  useEffect(() => {
    const st = useDesigner.getState();
    // sem consulta, ou com consulta mas sem campos no layout: a pessoa precisa passar pela fonte de dados
    if (!st.source?.sql.trim() || st.template.fields.length === 0) setModal('source');
  }, [meta.reportId]);

  const sourceApplied = (src: AppliedSource) => {
    let result: ReturnType<typeof M.applySource> | undefined;
    let laidOut = false;
    useDesigner.getState().setSource({ connectionId: src.connectionId, sql: src.sql });
    useDesigner.getState().edit((t) => { result = M.applySource(t, src.fields, src.parameters); laidOut = M.autoLayout(t, Object.fromEntries(src.fields.map((f) => [f.name, f.dbType]))); });
    setModal(null);
    const bits = [`${src.fields.length} campo(s)`];
    if (laidOut) bits.push('colunas montadas');
    if (result?.addedParams.length) bits.push(`filtro(s) criado(s): ${result.addedParams.join(', ')}`);
    if (result?.removedFields.length) bits.push(`campos que saíram: ${result.removedFields.join(', ')}`);
    say(`Consulta aplicada ao rascunho — ${bits.join(' · ')}. Salve para guardar a versão.`);
  };
  const [saveIssues, setSaveIssues] = useState<{ path: string; message: string }[]>([]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  const say = (text: string, kind: 'ok' | 'err' = 'ok') => globalToast(text, kind);
  const issues = useMemo(() => M.analyze(template), [template]);
  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warning');

  const save = async () => {
    setBusy(true); setSaveIssues([]);
    try {
      const r = await api.post<{ version: number }>(`/reports/${meta.reportId}/versions`, { template, comment: comment || undefined, source: sourceToSave(useDesigner.getState()) });
      useDesigner.getState().markSaved({ latestVersion: r.version });
      setModal(null); setComment('');
      say(`Salvo como versão ${r.version}`);
    } catch (e) {
      if (e instanceof ApiError && Array.isArray(e.details)) setSaveIssues(e.details as never);
      say(errorText(e), 'err');
    } finally { setBusy(false); }
  };

  const publish = async (version: number) => {
    try {
      const r = await api.post<ReportRow>(`/reports/${meta.reportId}/publish`, { version });
      useDesigner.getState().markSaved({ publishedVersion: r.publishedVersion, latestVersion: r.latestVersion });
      say(`Versão ${version} publicada`);
    } catch (e) { say(errorText(e), 'err'); }
  };
  const unpublish = async () => {
    try {
      await api.post(`/reports/${meta.reportId}/unpublish`);
      useDesigner.getState().markSaved({ publishedVersion: null });
      say('Relatório despublicado');
    } catch (e) { say(errorText(e), 'err'); }
  };

  // atalhos de teclado
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      const typing = tgt.closest('input, textarea, select, .cm-editor, [contenteditable]');
      const st = useDesigner.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); setModal('save'); return; }
      if (typing) return;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? st.redo() : st.undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); st.redo(); }
      else if (mod && e.key.toLowerCase() === 'c') { st.copySelected(); }
      else if (mod && e.key.toLowerCase() === 'v') { e.preventDefault(); st.paste(); }
      else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); st.duplicateSelected(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); st.deleteSelected(); }
      else if (e.key === 'Escape') st.select({ kind: 'none' });
      else if (e.key.startsWith('Arrow')) {
        const step = e.shiftKey ? 10 : 1;
        e.preventDefault();
        st.nudge(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // avisa ao sair com alterações pendentes
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const addTool = (tool: M.ElementKind) => {
    const st = useDesigner.getState();
    const sel = st.selection;
    const key = sel.kind === 'band' ? sel.key : sel.kind === 'element' ? M.locate(st.template, sel.id)?.key : (M.getBand(st.template, 'detail') ? 'detail' : M.bandOrder(st.template)[0]?.key);
    if (!key) return say('Adicione uma banda primeiro', 'err');
    st.addElement(key, M.makeElement(tool, { x: 4, y: 2 }));
  };

  return (
    <div className="designer">
      <div className="toolbar">
        <Link to="/reports" className="icon-btn" title="Voltar aos relatórios" aria-label="Voltar aos relatórios" onClick={(e) => { if (dirty) { e.preventDefault(); void askLeave().then((ok) => { if (ok) navigate('/reports'); }); } }}><Icon name="back" size={18} /></Link>
        <div className="title">
          <b>{meta.name}</b>
          <span className="muted small"> v{meta.latestVersion ?? '—'}{dirty ? ' · alterações não salvas' : ' · salvo'}{meta.publishedVersion ? ` · publicada v${meta.publishedVersion}` : ' · não publicada'}</span>
        </div>
        <div className="sep" />
        {TOOLS.map((t) => (
          <button key={t.tool} className="btn tool" title={`Inserir ${t.label} (ou arraste)`} draggable
            onDragStart={(e) => { e.dataTransfer.setData(DND_TYPE, JSON.stringify({ kind: 'tool', tool: t.tool } satisfies DndPayload)); e.dataTransfer.effectAllowed = 'copy'; }}
            onClick={() => addTool(t.tool)}><span>{t.icon}</span>{t.label}</button>
        ))}
        <div className="sep" />
        <button className="icon-btn" disabled={!canUndo} onClick={() => useDesigner.getState().undo()} title="Desfazer (Ctrl+Z)" aria-label="Desfazer"><Icon name="undo" size={17} /></button>
        <button className="icon-btn" disabled={!canRedo} onClick={() => useDesigner.getState().redo()} title="Refazer (Ctrl+Y)" aria-label="Refazer"><Icon name="redo" size={17} /></button>
        <div className="sep" />
        <button className="icon-btn" onClick={() => useDesigner.getState().setZoom(zoom - 0.25)} title="Reduzir" aria-label="Reduzir zoom"><Icon name="zoomOut" size={17} /></button>
        <span className="zoom">{Math.round(zoom * 100)}%</span>
        <button className="icon-btn" onClick={() => useDesigner.getState().setZoom(zoom + 0.25)} title="Ampliar" aria-label="Ampliar zoom"><Icon name="zoomIn" size={17} /></button>
        <label className="chk" title="Mostrar grade"><input type="checkbox" checked={grid.show} onChange={(e) => useDesigner.getState().setGrid({ show: e.target.checked })} />Grade</label>
        <label className="chk" title="Encaixar na grade"><input type="checkbox" checked={grid.snap} onChange={(e) => useDesigner.getState().setGrid({ snap: e.target.checked })} />Encaixar</label>
        <div className="spacer" />
        <button className={`issues-pill ${errors.length ? 'err' : warnings.length ? 'warn' : 'ok'}`} onClick={() => setModal('issues')} title="Problemas no relatório">
          <Icon name={errors.length ? 'xCircle' : warnings.length ? 'alert' : 'checkCircle'} size={14} />{errors.length ? `${errors.length} erro(s)` : warnings.length ? `${warnings.length} aviso(s)` : 'Sem problemas'}
        </button>
        <button className={`btn ${hasSource ? '' : 'attention'}`} onClick={() => setModal('source')} title="Conexão e consulta SQL deste relatório"><Icon name="database" size={15} />Fonte de dados</button>
        <button className="btn" onClick={() => setModal('versions')}><Icon name="layers" size={15} />Versões</button>
        <button className="btn" onClick={() => setModal('preview')} disabled={errors.length > 0} title={errors.length ? 'Corrija os erros antes de visualizar' : ''}><Icon name="eye" size={15} />Pré-visualizar</button>
        <button className="btn primary" onClick={() => setModal('save')} disabled={!dirty && !!meta.latestVersion} title="Ctrl+S"><Icon name="save" size={15} />Salvar</button>
      </div>

      <div className="workspace">
        <DataPanel onEditSource={() => setModal('source')} />
        <Canvas />
        <Properties />
      </div>

      {modal === 'source' && <SourceModal source={source} needsFields={template.fields.length === 0} published={meta.publishedVersion} onClose={() => setModal(null)} onApplied={sourceApplied} />}
      {modal === 'preview' && <PreviewModal reportId={meta.reportId} template={template} source={sourceToSave(useDesigner.getState())} onClose={() => setModal(null)} />}
      {modal === 'versions' && (
        <VersionsModal reportId={meta.reportId} published={meta.publishedVersion} dirty={dirty} onClose={() => setModal(null)}
          onOpen={async (v) => { await reload(v); setModal(null); }} onPublish={publish} onUnpublish={unpublish} />
      )}
      {modal === 'save' && (
        <Modal title="Salvar nova versão" onClose={() => setModal(null)} width={460}>
          <form className="modal-body" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <label>O que mudou? <span className="muted small">(opcional)</span>
              <input value={comment} onChange={(e) => setComment(e.target.value)} autoFocus maxLength={300} placeholder="ex.: adicionado subtotal por região" />
            </label>
            {saveIssues.length > 0 && <div className="alert error"><ul>{saveIssues.map((i, k) => <li key={k}><code>{i.path}</code> {i.message}</li>)}</ul></div>}
            {errors.length > 0 && <div className="alert error">O relatório tem {errors.length} erro(s) e será recusado pelo servidor.</div>}
            <div className="modal-actions"><button type="button" className="btn ghost" onClick={() => setModal(null)}>Cancelar</button><button className="btn primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button></div>
          </form>
        </Modal>
      )}
      {modal === 'issues' && (
        <Modal title="Problemas" onClose={() => setModal(null)} width={640}>
          <div className="modal-body">
            {issues.length === 0 && <p>Nenhum problema encontrado. 🎉</p>}
            <ul className="issue-list">
              {issues.map((i, k) => (
                <li key={k} className={i.level} onClick={() => {
                  const tg = M.issueTarget(template, i.path);
                  const st = useDesigner.getState();
                  if (tg.elementId) st.select({ kind: 'element', id: tg.elementId });
                  else if (tg.band) st.select({ kind: 'band', key: tg.band });
                  setModal(null);
                }}>
                  <span>{i.level === 'error' ? '✗' : '⚠'}</span><div><div>{i.message}</div><code>{i.path}</code></div>
                </li>
              ))}
            </ul>
          </div>
        </Modal>
      )}
    </div>
  );
}
