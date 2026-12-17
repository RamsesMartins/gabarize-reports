import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText, fetchFile, saveBlob, type CatalogItem, type ExecutionRow } from '../api';
import { useAuth } from '../auth';
import { bytesText, durationText, FORMAT_LABEL, friendlyError, isFinal, STATUS_LABEL, summarizeParams } from '../run/params';

export function Executions() {
  const { user } = useAuth();
  const tech = user!.role !== 'viewer';
  const [rows, setRows] = useState<ExecutionRow[] | null>(null);
  const [defs, setDefs] = useState<Record<string, CatalogItem['parameters']>>({});
  const [error, setError] = useState('');
  const timer = useRef<number>();

  const load = useCallback(async () => {
    try { setRows(await api.get<ExecutionRow[]>('/executions?limit=100')); setError(''); } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void load(); api.get<CatalogItem[]>('/catalog').then((c) => setDefs(Object.fromEntries(c.map((r) => [r.id, r.parameters])))).catch(() => {}); }, [load]);
  useEffect(() => {
    window.clearTimeout(timer.current);
    const pending = rows?.some((r) => !isFinal(r.status));
    timer.current = window.setTimeout(load, pending ? 1500 : 15000);
    return () => window.clearTimeout(timer.current);
  }, [rows, load]);

  const download = async (r: ExecutionRow) => {
    try { const f = await fetchFile(`/executions/${r.id}/file`); saveBlob(f.blob, f.filename); } catch (e) { setError(errorText(e)); }
  };
  const cancel = async (r: ExecutionRow) => { try { await api.post(`/executions/${r.id}/cancel`); await load(); } catch (e) { setError(errorText(e)); } };

  return (
    <>
      <div className="page-head"><h1>{tech ? 'Execuções' : 'Minhas execuções'}</h1><button className="btn" onClick={load}>Atualizar</button></div>
      {error && <div className="alert error">{error}</div>}
      <div className="card table-card">
        <table>
          <thead><tr><th>Relatório</th>{tech && <th>Usuário</th>}<th>Filtros</th><th>Quando</th><th>Situação</th><th>Resultado</th><th /></tr></thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id}>
                <td><b>{r.reportName}</b><div className="muted small">{FORMAT_LABEL[r.format]} · v{r.version}</div></td>
                {tech && <td>{r.userName ?? '—'}</td>}
                <td className="small">{summarizeParams(defs[r.reportId] ?? [], r.params)}</td>
                <td className="muted small">{new Date(r.enqueuedAt).toLocaleString('pt-BR')}</td>
                <td><span className={`pill ${r.status}`}>{STATUS_LABEL[r.status]}</span>
                  {r.status === 'error' && <div className="small err-text" title={r.error ?? ''}>{friendlyError(r.errorCode, r.error)}</div>}</td>
                <td className="small muted">{r.status === 'success' ? `${r.rowCount ?? 0} linhas · ${bytesText(r.bytes)} · ${durationText(r.startedAt, r.finishedAt)}` : '—'}</td>
                <td className="right nowrap">
                  {r.status === 'success' && r.fileAvailable && <button className="btn small" onClick={() => download(r)}>Baixar</button>}
                  {r.status === 'success' && !r.fileAvailable && <span className="muted small">arquivo expirado </span>}
                  {!isFinal(r.status) && <button className="btn small" onClick={() => cancel(r)}>Cancelar</button>}{' '}
                  {defs[r.reportId] && <Link className="btn small" to={`/run/${r.reportId}`} state={{ params: r.params ?? {} }}>Executar de novo</Link>}
                </td>
              </tr>
            ))}
            {rows?.length === 0 && <tr><td colSpan={7} className="muted center-text">Você ainda não executou nenhum relatório.</td></tr>}
            {!rows && <tr><td colSpan={7} className="muted center-text">Carregando…</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
