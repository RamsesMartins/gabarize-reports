import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, ApiError, errorText, fetchFile, saveBlob, type CatalogItem, type ExecutionRow } from '../api';
import { useAuth } from '../auth';
import { buildParams, DOWNLOAD_LABEL, durationText, FORMAT_LABEL, friendlyError, initialValues, isFinal, labelOf, STATUS_LABEL, type FormValues, type RunFormat } from '../run/params';

type Result = { kind: 'html'; html: string } | { kind: 'pdf'; url: string } | { kind: 'xlsx' };

export function Run() {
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
      if (cur.status === 'success') await showResult(cur);
      else if (cur.status === 'error') setError(friendlyError(cur.errorCode, cur.error));
    } catch (e) {
      if (!alive.current) return;
      setError(e instanceof ApiError && e.status === 429 ? e.message : errorText(e));
    } finally { if (alive.current) setBusy(false); }
  };

  const cancel = async () => { if (exec) await api.post(`/executions/${exec.id}/cancel`).catch(() => {}); };
  const download = async () => {
    if (!exec) return;
    try { const f = await fetchFile(`/executions/${exec.id}/file`); saveBlob(f.blob, f.filename); } catch (e) { setError(errorText(e)); }
  };

  if (loadError) return <div className="card"><div className="alert error">{loadError}</div><Link to="/">← Voltar ao catálogo</Link></div>;
  if (!report) return <div className="muted center-text">Carregando…</div>;

  const running = busy && exec && !isFinal(exec.status);
  return (
    <>
      <div className="crumbs"><Link to="/">Relatórios</Link> / <b>{report.name}</b></div>
      <div className="run-layout">
        <form className="card run-form" onSubmit={run} noValidate>
          <h2>{report.name}</h2>
          {report.description && <p className="muted">{report.description}</p>}
          {report.parameters.length === 0 && <p className="muted small">Este relatório não tem filtros.</p>}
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
              {errors[p.name] && <em className="field-error" role="alert">{errors[p.name]}</em>}
            </label>
          ))}
          <div className="fmt">
            <span className="muted small">Formato</span>
            <div className="seg">
              {(Object.keys(FORMAT_LABEL) as RunFormat[]).map((f) => (
                <button type="button" key={f} className={format === f ? 'on' : ''} onClick={() => setFormat(f)}>{FORMAT_LABEL[f]}</button>
              ))}
            </div>
          </div>
          <button className="btn primary big" disabled={busy}>{busy ? 'Gerando…' : 'Gerar relatório'}</button>
        </form>

        <section className="run-result">
          {!exec && !error && <div className="card empty muted">Preencha os filtros e clique em <b>Gerar relatório</b>.</div>}
          {exec && (
            <div className={`status-bar ${exec.status}`} role="status">
              <span className="dot" />
              <b>{STATUS_LABEL[exec.status]}</b>
              {exec.status === 'success' && <span className="muted"> · {exec.rowCount ?? 0} linha(s) · {durationText(exec.startedAt, exec.finishedAt)}</span>}
              {exec.status === 'queued' && <span className="muted"> · aguardando vaga para executar</span>}
              <span className="grow" />
              {running && <button className="btn small" type="button" onClick={cancel}>Cancelar</button>}
              {exec.status === 'success' && <button className="btn small" type="button" onClick={download}>Baixar {DOWNLOAD_LABEL[exec.format]}</button>}
            </div>
          )}
          {error && <div className="alert error" role="alert">{error}</div>}
          {result?.kind === 'html' && <iframe className="viewer" title="Relatório" sandbox="" srcDoc={result.html} />}
          {result?.kind === 'pdf' && <iframe className="viewer" title="Relatório em PDF" src={result.url} />}
          {result?.kind === 'xlsx' && <div className="card empty">O arquivo Excel foi baixado. <button className="btn small" onClick={download}>Baixar de novo</button></div>}
        </section>
      </div>
    </>
  );
}
