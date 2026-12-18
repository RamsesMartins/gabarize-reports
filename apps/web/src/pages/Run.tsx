import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, ApiError, errorText, fetchFile, saveBlob, type CatalogItem, type ExecutionRow } from '../api';
import { useAuth } from '../auth';
import { Icon, type IconName } from '../components/Icon';
import { Alert, EmptyState, Skeleton, useToast } from '../components/feedback';
import { buildParams, DOWNLOAD_LABEL, durationText, FORMAT_LABEL, friendlyError, initialValues, isFinal, labelOf, STATUS_LABEL, type FormValues, type RunFormat } from '../run/params';

type Result = { kind: 'html'; html: string } | { kind: 'pdf'; url: string } | { kind: 'xlsx' };

const FMT_ICON: Record<RunFormat, IconName> = { html: 'globe', pdf: 'pdf', xlsx: 'excel' };
const FMT_HINT: Record<RunFormat, string> = { html: 'Ver aqui na tela', pdf: 'Arquivo para imprimir ou enviar', xlsx: 'Planilha para analisar' };

export function Run() {
  const toast = useToast();
  const { id } = useParams();
  const { user } = useAuth();
  const location = useLocation();
  const [report, setReport] = useState<CatalogItem | null>(null);
  const [loadError, setLoadError] = useState('');
  const [values, setValues] = useState<FormValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [format, setFormat] = useState<RunFormat>('html');
  const [exec, setExec] = useState<ExecutionRow | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const blobUrl = useRef<string | null>(null);
  const storeKey = `gz_run_${user!.id}_${id}`;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; if (blobUrl.current) URL.revokeObjectURL(blobUrl.current); };
  }, []);

  useEffect(() => {
    api.get<CatalogItem[]>('/catalog').then((list) => {
      const r = list.find((x) => x.id === id);
      if (!r) return setLoadError('Relatório não encontrado ou você não tem acesso a ele.');
      setReport(r);
      const fromHistory = (location.state as { params?: Record<string, unknown> } | null)?.params;
      let saved: FormValues = {};
      if (fromHistory) saved = Object.fromEntries(Object.entries(fromHistory).map(([k, v]) => [k, String(v)]));
      else try { saved = JSON.parse(localStorage.getItem(storeKey) ?? '{}'); } catch { /* ignora */ }
      setValues(initialValues(r.parameters, saved));
    }).catch((e) => setLoadError(errorText(e)));
  }, [id, storeKey, location.state]);

  const reset = () => {
    if (blobUrl.current) { URL.revokeObjectURL(blobUrl.current); blobUrl.current = null; }
    setResult(null); setError(''); setExec(null);
  };

  const showResult = useCallback(async (e: ExecutionRow) => {
    const file = await fetchFile(`/executions/${e.id}/file`);
    if (!alive.current) return;
    if (e.format === 'html') setResult({ kind: 'html', html: await file.blob.text() });
    else if (e.format === 'pdf') { blobUrl.current = URL.createObjectURL(file.blob); setResult({ kind: 'pdf', url: blobUrl.current }); }
    else { saveBlob(file.blob, file.filename); setResult({ kind: 'xlsx' }); }
  }, []);

  const run = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!report) return;
    const built = buildParams(report.parameters, values);
    setErrors(built.errors);
    if (Object.keys(built.errors).length) return;
    localStorage.setItem(storeKey, JSON.stringify(values));
    reset();
    setBusy(true);
    try {
      const { id: execId } = await api.post<{ id: string }>(`/reports/${report.id}/execute`, { params: built.params, format });
      let cur: ExecutionRow;
      for (;;) {
        cur = await api.get<ExecutionRow>(`/executions/${execId}`);
        if (!alive.current) return;
        setExec(cur);
        if (isFinal(cur.status)) break;
        await new Promise((r) => setTimeout(r, cur.status === 'queued' ? 900 : 500));
      }
      if (cur.status === 'success') { await showResult(cur); toast('Relatório gerado'); }
      else if (cur.status === 'error') setError(friendlyError(cur.errorCode, cur.error));
    } catch (e) {
      if (!alive.current) return;
      setError(e instanceof ApiError && e.status === 429 ? e.message : errorText(e));
    } finally { if (alive.current) setBusy(false); }
  };

  const cancel = async () => { if (exec) await api.post(`/executions/${exec.id}/cancel`).catch(() => {}); };
  const download = async () => {
    if (!exec) return;
    try { const f = await fetchFile(`/executions/${exec.id}/file`); saveBlob(f.blob, f.filename); toast(`${f.filename} baixado`); } catch (e) { setError(errorText(e)); }
  };

  if (loadError) return <div className="card"><EmptyState icon="alert" title="Não foi possível abrir o relatório" action={<Link className="btn primary" to="/"><Icon name="back" size={16} />Voltar aos relatórios</Link>}>{loadError}</EmptyState></div>;
  if (!report) return <div className="run-layout"><div className="card"><Skeleton rows={5} /></div><div className="card"><Skeleton rows={3} /></div></div>;

  const running = busy && exec && !isFinal(exec.status);
  return (
    <>
      <nav className="crumbs" aria-label="Você está em"><Link to="/"><Icon name="back" size={15} />Relatórios</Link><Icon name="chevron" size={13} /><b>{report.name}</b></nav>
      <div className="run-layout">
        <form className="card run-form" onSubmit={run} noValidate>
          <h2>{report.name}</h2>
          {report.description && <p className="muted">{report.description}</p>}
          {report.parameters.length === 0 && <p className="muted small">Este relatório não tem filtros: é só gerar.</p>}
          {report.parameters.map((p) => (
            <label key={p.name} className={errors[p.name] ? 'has-error' : ''}>
              <span>{labelOf(p)}{p.required && <b className="req"> *</b>}</span>
              {p.type === 'boolean' ? (
                <select value={values[p.name] ?? ''} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })}>
                  <option value="">—</option><option value="true">Sim</option><option value="false">Não</option>
                </select>
              ) : (
                <input
                  type={p.type === 'date' ? 'date' : 'text'} inputMode={p.type === 'number' ? 'decimal' : undefined}
                  value={values[p.name] ?? ''} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })}
                />
              )}
              {errors[p.name] && <em className="field-error" role="alert"><Icon name="alert" size={13} />{errors[p.name]}</em>}
            </label>
          ))}
          <div className="fmt">
            <span className="muted small">Formato de saída</span>
            <div className="seg" role="radiogroup" aria-label="Formato de saída">
              {(Object.keys(FORMAT_LABEL) as RunFormat[]).map((f) => (
                <button type="button" role="radio" aria-checked={format === f} aria-label={FORMAT_LABEL[f]} key={f} className={format === f ? 'on' : ''} onClick={() => setFormat(f)} title={FMT_HINT[f]}><Icon name={FMT_ICON[f]} size={15} />{FORMAT_LABEL[f]}</button>
              ))}
            </div>
            <span className="field-hint">{FMT_HINT[format]}</span>
          </div>
          <button className="btn primary big" disabled={busy}>{busy ? 'Gerando…' : <><Icon name="play" size={16} />Gerar relatório</>}</button>
        </form>

        <section className="run-result">
          {!exec && !error && <div className="card"><EmptyState icon="file" title="Pronto para gerar">Preencha os filtros ao lado e clique em <b>Gerar relatório</b>. O resultado aparece aqui.</EmptyState></div>}
          {exec && (
            <div className={`status-bar ${exec.status}`} role="status">
              <span className="dot" />
              <b>{STATUS_LABEL[exec.status]}</b>
              {exec.status === 'success' && <span className="muted"> · {exec.rowCount ?? 0} linha(s) · {durationText(exec.startedAt, exec.finishedAt)}</span>}
              {exec.status === 'queued' && <span className="muted"> · aguardando vaga para executar</span>}
              <span className="grow" />
              {running && <button className="btn small" type="button" onClick={cancel}><Icon name="stop" size={12} />Cancelar</button>}
              {exec.status === 'success' && <button className="btn small primary" type="button" onClick={download}><Icon name="download" size={14} />Baixar {DOWNLOAD_LABEL[exec.format]}</button>}
            </div>
          )}
          {running && <div className="progress" aria-hidden="true" />}
          {error && <Alert>{error}</Alert>}
          {result?.kind === 'html' && <iframe className="viewer" title="Relatório" sandbox="" srcDoc={result.html} />}
          {result?.kind === 'pdf' && <iframe className="viewer" title="Relatório em PDF" src={result.url} />}
          {result?.kind === 'xlsx' && <div className="card"><EmptyState icon="excel" title="Planilha baixada" action={<button className="btn" onClick={download}><Icon name="download" size={15} />Baixar de novo</button>}>O arquivo Excel foi salvo na pasta de downloads do seu navegador.</EmptyState></div>}
        </section>
      </div>
    </>
  );
}
