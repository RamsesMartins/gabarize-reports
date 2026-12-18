import { useEffect, useMemo, useState } from 'react';
import { api, errorText } from './../api';
import type { Template } from './model';
import { Modal } from './ui';

interface PreviewResult { html: string; pageCount: number; rowCount: number; truncated: boolean }

export function PreviewModal({ reportId, template, source, onClose }: { reportId: string; template: Template; source: { connectionId: string; sql: string } | undefined; onClose(): void }) {
  const storeKey = `gz_preview_${reportId}`;
  const [values, setValues] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem(storeKey) ?? '{}'); } catch { return {}; }
  });
  const [limit, setLimit] = useState(200);
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const params = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const p of template.parameters) {
      const raw = values[p.name] ?? (p.default == null ? '' : String(p.default));
      if (raw === '') continue;
      out[p.name] = p.type === 'number' ? Number(raw) : p.type === 'boolean' ? raw === 'true' : raw;
    }
    return out;
  }, [values, template.parameters]);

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
    if (template.parameters.every((p) => !p.required || p.default != null || values[p.name])) void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal title="Pré-visualização" onClose={onClose} width={960}>
      <div className="preview-bar">
        {template.parameters.map((p) => (
          <label key={p.name}>{p.label ?? p.name}{p.required && ' *'}
            {p.type === 'boolean' ? (
              <select value={values[p.name] ?? ''} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })}><option value="">—</option><option value="true">Sim</option><option value="false">Não</option></select>
            ) : (
              <input type={p.type === 'date' ? 'date' : p.type === 'number' ? 'number' : 'text'} value={values[p.name] ?? (p.default == null ? '' : String(p.default))} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })} />
            )}
          </label>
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
