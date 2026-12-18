import { useEffect, useMemo, useState } from 'react';
import { api, errorText } from './../api';
import type { Template } from './model';
import { Modal } from './ui';
import { ParamField, type FetchOptions } from '../run/ParamField';
import { buildParams, initialValues, labelOf, type FormValues, type ParamDef } from '../run/params';

interface PreviewResult { html: string; pageCount: number; rowCount: number; truncated: boolean }

export function PreviewModal({ reportId, template, source, onClose }: { reportId: string; template: Template; source: { connectionId: string; sql: string } | undefined; onClose(): void }) {
  const storeKey = `gz_preview_${reportId}`;
  const defs = template.parameters as unknown as ParamDef[];
  const [values, setValues] = useState<FormValues>(() => {
    let saved: FormValues = {};
    try { saved = JSON.parse(localStorage.getItem(storeKey) ?? '{}'); } catch { /* ignora */ }
    return initialValues(defs, saved);
  });
  const [limit, setLimit] = useState(200);
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const params = useMemo(() => buildParams(defs, values).params, [values, defs]);
  // as listas do designer usam o template e a consulta do rascunho
  const fetchOptions: FetchOptions = (name, deps) => api.post(`/reports/${reportId}/lookup`, { parameter: name, params: deps, template, source });

  const run = async () => {
    setBusy(true); setError('');
    localStorage.setItem(storeKey, JSON.stringify(values));
    try {
      setResult(await api.post<PreviewResult>(`/reports/${reportId}/preview`, { template, params, limit, source }));
    } catch (e) {
      setResult(null);
      const det = (e as { details?: { path: string; message: string }[] }).details;
      setError(errorText(e) + (Array.isArray(det) ? '\n' + det.slice(0, 5).map((d) => `• ${d.path}: ${d.message}`).join('\n') : ''));
    } finally { setBusy(false); }
  };
  // roda sozinho quando não há parâmetros obrigatórios pendentes
  useEffect(() => {
    if (Object.keys(buildParams(defs, values).errors).length === 0) void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal title="Pré-visualização" onClose={onClose} width={960}>
      <div className="preview-bar">
        {defs.map((p) => (
          <div key={p.name} className={`field pv-field ${p.multiple ? 'wide' : ''}`}>
            <label id={`pv-${p.name}-label`} htmlFor={`pv-${p.name}`}>{labelOf(p)}{p.required && ' *'}</label>
            <ParamField def={p} id={`pv-${p.name}`} values={values} onChange={(v) => setValues((cur) => ({ ...cur, [p.name]: v }))} fetchOptions={fetchOptions} />
          </div>
        ))}
        <label>Máx. linhas<input type="number" min={1} max={5000} value={limit} onChange={(e) => setLimit(Math.max(1, Math.min(5000, Number(e.target.value) || 1)))} /></label>
        <button className="btn primary" onClick={run} disabled={busy}>{busy ? 'Gerando…' : 'Atualizar'}</button>
      </div>
      {error && <div className="alert error pre">{error}</div>}
      {result && (
        <div className="muted small pad-x">
          {result.rowCount} linha(s) · {result.pageCount} página(s)
          {result.truncated && <b className="warn"> · limitado a {limit} linhas (a execução real traz todas)</b>}
        </div>
      )}
      <div className="preview-frame">
        {/* o HTML vem do motor e contém dados do banco: iframe sem scripts e sem acesso à origem */}
        {result ? <iframe title="Pré-visualização do relatório" sandbox="" srcDoc={result.html} /> : !error && <div className="muted center">{busy ? 'Gerando…' : 'Preencha os parâmetros e clique em Atualizar.'}</div>}
      </div>
    </Modal>
  );
}
