import { useEffect, useState, type FormEvent } from 'react';
import { api, errorText, type Connection, type Dataset } from '../api';

export function Datasets() {
  const [rows, setRows] = useState<Dataset[] | null>(null);
  const [conns, setConns] = useState<Connection[]>([]);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [connectionId, setConnectionId] = useState('');
  const [sql, setSql] = useState('SELECT * FROM minha_tabela\nWHERE data >= $P{inicio}');
  const load = () => api.get<Dataset[]>('/datasets').then(setRows).catch((e) => setError(errorText(e)));
  useEffect(() => {
    void load();
    api.get<Connection[]>('/connections').then((c) => { setConns(c); setConnectionId((cur) => cur || c[0]?.id || ''); }).catch(() => {});
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try { await api.post('/datasets', { name, connectionId, sql }); setName(''); await load(); } catch (err) { setError(errorText(err)); }
  };
  const remove = async (d: Dataset) => {
    if (!confirm(`Excluir o dataset "${d.name}"?`)) return;
    try { await api.del(`/datasets/${d.id}`); await load(); } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <div className="page-head"><h1>Datasets</h1></div>
      {error && <div className="alert error">{error}</div>}
      <form className="card form-stack" onSubmit={create}>
        <h3>Novo dataset</h3>
        <div className="form-inline">
          <label>Nome<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
          <label>Conexão
            <select value={connectionId} onChange={(e) => setConnectionId(e.target.value)} required>
              {conns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>
        <label>Consulta SQL <span className="muted small">(somente SELECT; use <code>$P{'{nome}'}</code> para parâmetros)</span>
          <textarea className="mono" rows={7} value={sql} onChange={(e) => setSql(e.target.value)} required spellCheck={false} />
        </label>
        <div><button className="btn primary" disabled={!conns.length}>Cadastrar e descobrir campos</button></div>
      </form>
      <div className="card table-card">
        <table>
          <thead><tr><th>Nome</th><th>Campos</th><th>Parâmetros</th><th /></tr></thead>
          <tbody>
            {rows?.map((d) => (
              <tr key={d.id}>
                <td>{d.name}</td>
                <td className="small">{d.fields.length ? d.fields.map((f) => <span key={f.name} className="chip">{f.name}<i>{f.type}</i></span>) : <span className="muted">não descobertos (verifique a conexão)</span>}</td>
                <td className="small">{d.parameters.map((p) => <span key={p} className="chip param">{p}</span>)}</td>
                <td className="right"><button className="btn ghost danger" onClick={() => remove(d)}>Excluir</button></td>
              </tr>
            ))}
            {rows?.length === 0 && <tr><td colSpan={4} className="muted center-text">Nenhum dataset.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
