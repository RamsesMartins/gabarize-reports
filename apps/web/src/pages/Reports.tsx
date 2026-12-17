import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorText, type Dataset, type ReportRow } from '../api';
import { AccessModal } from './AccessModal';

export function Reports() {
  const nav = useNavigate();
  const [rows, setRows] = useState<ReportRow[] | null>(null);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [datasetId, setDatasetId] = useState('');
  const [error, setError] = useState('');
  const [access, setAccess] = useState<ReportRow | null>(null);

  const load = () => {
    api.get<ReportRow[]>('/reports').then(setRows).catch((e) => setError(errorText(e)));
    api.get<Dataset[]>('/datasets').then((d) => { setDatasets(d); setDatasetId((cur) => cur || d[0]?.id || ''); }).catch(() => {});
  };
  useEffect(load, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const r = await api.post<ReportRow>('/reports', { name, datasetId });
      nav(`/designer/${r.id}`);
    } catch (err) { setError(errorText(err)); }
  };
  const remove = async (r: ReportRow) => {
    if (!confirm(`Excluir o relatório "${r.name}" e todas as suas versões?`)) return;
    try { await api.del(`/reports/${r.id}`); load(); } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <div className="page-head">
        <h1>Relatórios</h1>
        <button className="btn primary" onClick={() => setCreating(true)} disabled={!datasets.length}>Novo relatório</button>
      </div>
      {error && <div className="alert error">{error}</div>}
      {!datasets.length && rows && (
        <div className="alert info">Para criar um relatório, cadastre antes uma <Link to="/connections">conexão</Link> e um <Link to="/datasets">dataset</Link>.</div>
      )}
      {creating && (
        <form className="card form-inline" onSubmit={create}>
          <label>Nome<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></label>
          <label>Dataset
            <select value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
              {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <button className="btn primary">Criar e abrir no designer</button>
          <button type="button" className="btn ghost" onClick={() => setCreating(false)}>Cancelar</button>
        </form>
      )}
      <div className="card table-card">
        <table>
          <thead><tr><th>Nome</th><th>Dataset</th><th>Versão</th><th>Publicada</th><th>Acesso</th><th>Atualizado</th><th /></tr></thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id}>
                <td><Link to={`/designer/${r.id}`}>{r.name}</Link></td>
                <td>{datasets.find((d) => d.id === r.datasetId)?.name ?? '—'}</td>
                <td>{r.latestVersion ?? '—'}</td>
                <td>{r.publishedVersion ? <span className="badge ok">v{r.publishedVersion}</span> : <span className="badge">rascunho</span>}</td>
                <td className="small">{r.visibility === 'all_users' ? 'Todos' : 'Restrito'}</td>
                <td className="muted">{new Date(r.updatedAt).toLocaleString('pt-BR')}</td>
                <td className="right nowrap"><Link className="btn small" to={`/run/${r.id}`}>Executar</Link> <button className="btn small" onClick={() => setAccess(r)}>Acesso</button> <button className="btn ghost danger" onClick={() => remove(r)}>Excluir</button></td>
              </tr>
            ))}
            {rows?.length === 0 && <tr><td colSpan={7} className="muted center-text">Nenhum relatório ainda.</td></tr>}
            {!rows && <tr><td colSpan={7} className="muted center-text">Carregando…</td></tr>}
          </tbody>
        </table>
      </div>
      {access && <AccessModal report={access} onClose={() => setAccess(null)} onSaved={() => { setAccess(null); load(); }} />}
    </>
  );
}
