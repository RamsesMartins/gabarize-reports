import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText, type Connection, type Dataset } from '../api';
import { Icon } from '../components/Icon';
import { Alert, EmptyState, PageHead, Skeleton, useConfirm, useToast } from '../components/feedback';

export function Datasets() {
  const toast = useToast();
  const confirm = useConfirm();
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
    try { await api.post('/datasets', { name, connectionId, sql }); toast(`Dataset “${name}” cadastrado`); setName(''); await load(); } catch (err) { setError(errorText(err)); }
  };
  const remove = async (d: Dataset) => {
    const ok = await confirm({ title: `Excluir o dataset “${d.name}”?`, message: 'Relatórios que usam este dataset impedem a exclusão.', confirmLabel: 'Excluir dataset', danger: true });
    if (!ok) return;
    try { await api.del(`/datasets/${d.id}`); toast('Dataset excluído'); await load(); } catch (e) { toast(errorText(e), 'err'); }
  };

  return (
    <>
      <PageHead title="Datasets" subtitle="Uma consulta SQL sobre uma conexão. Os relatórios leem os dados daqui." />
      {error && <Alert>{error}</Alert>}
      {conns.length === 0 && <Alert kind="info">Cadastre uma <Link to="/connections">conexão</Link> antes de criar datasets.</Alert>}
      <form className="card form-stack" onSubmit={create}>
        <div className="card-title"><Icon name="plus" size={18} /><h3>Novo dataset</h3></div>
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
        <div><button className="btn primary" disabled={!conns.length}>Cadastrar e descobrir campos</button> <span className="field-hint">Os campos e parâmetros são detectados automaticamente.</span></div>
      </form>
      <div className="card table-card table-scroll">
        {!rows ? <Skeleton rows={3} cols={3} /> : rows.length === 0 ? <EmptyState icon="table" title="Nenhum dataset ainda">Use o formulário acima para cadastrar a primeira consulta.</EmptyState> : <table>
          <thead><tr><th>Nome</th><th>Campos</th><th>Parâmetros</th><th /></tr></thead>
          <tbody>
            {rows?.map((d) => (
              <tr key={d.id}>
                <td>{d.name}</td>
                <td className="small">{d.fields.length ? d.fields.map((f) => <span key={f.name} className="chip">{f.name}<i>{f.type}</i></span>) : <span className="muted">não descobertos (verifique a conexão)</span>}</td>
                <td className="small">{d.parameters.map((p) => <span key={p} className="chip param">{p}</span>)}</td>
                <td className="right"><button className="icon-btn danger" onClick={() => remove(d)} title="Excluir" aria-label={`Excluir ${d.name}`}><Icon name="trash" size={16} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>}
      </div>
    </>
  );
}
