import { useEffect, useState, type FormEvent } from 'react';
import { api, errorText, type Connection } from '../api';
import { Icon } from '../components/Icon';
import { Alert, EmptyState, PageHead, Skeleton, useConfirm, useToast } from '../components/feedback';

const PORTS: Record<string, number> = { postgres: 5432, mysql: 3306, mssql: 1433, oracle: 1521 };

export function Connections() {
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState<Connection[] | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Record<string, string>>({});
  const [f, setF] = useState({ name: '', dialect: 'postgres', host: '', port: 5432, database: '', username: '', password: '', trustServerCertificate: false, maxConcurrent: 10 });
  const set = (k: string, v: unknown) => setF((s) => ({ ...s, [k]: v }));
  const load = () => api.get<Connection[]>('/connections').then(setRows).catch((e) => setError(errorText(e)));
  useEffect(() => { void load(); }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/connections', f);
      toast(`Conexão “${f.name}” cadastrada`);
      setF((s) => ({ ...s, name: '', password: '' }));
      await load();
    } catch (err) { setError(errorText(err)); }
  };
  const test = async (c: Connection) => {
    setResult((r) => ({ ...r, [c.id]: 'Testando…' }));
    try {
      const t = await api.post<{ ok: boolean; latencyMs: number; serverVersion?: string; error?: string }>(`/connections/${c.id}/test`);
      setResult((r) => ({ ...r, [c.id]: t.ok ? `✓ Conectou em ${t.latencyMs} ms (${t.serverVersion ?? '?'})` : `✗ ${t.error}` }));
    } catch (err) { setResult((r) => ({ ...r, [c.id]: `✗ ${errorText(err)}` })); }
  };
  const remove = async (c: Connection) => {
    const ok = await confirm({ title: `Excluir a conexão “${c.name}”?`, message: 'Conexões usadas por datasets não podem ser excluídas.', confirmLabel: 'Excluir conexão', danger: true });
    if (!ok) return;
    try { await api.del(`/connections/${c.id}`); toast('Conexão excluída'); await load(); } catch (e) { toast(errorText(e), 'err'); }
  };

  return (
    <>
      <PageHead title="Conexões" subtitle="Bancos de dados que os datasets podem consultar. Use sempre um usuário somente leitura." />
      {error && <Alert>{error}</Alert>}
      <form className="card form-grid" onSubmit={create}>
        <div className="card-title" style={{ gridColumn: "1/-1" }}><Icon name="plus" size={18} /><h3>Nova conexão</h3></div>
        <label>Nome<input value={f.name} onChange={(e) => set('name', e.target.value)} required /></label>
        <label>Banco
          <select value={f.dialect} onChange={(e) => { set('dialect', e.target.value); set('port', PORTS[e.target.value]); }}>
            <option value="postgres">PostgreSQL</option><option value="mysql">MySQL</option>
            <option value="mssql">SQL Server</option><option value="oracle">Oracle</option>
          </select>
        </label>
        <label>Servidor<input value={f.host} onChange={(e) => set('host', e.target.value)} required /></label>
        <label>Porta<input type="number" value={f.port} onChange={(e) => set('port', Number(e.target.value))} /></label>
        <label>{f.dialect === 'oracle' ? 'Service name' : 'Banco de dados'}<input value={f.database} onChange={(e) => set('database', e.target.value)} required /></label>
        <label>Usuário (somente leitura)<input value={f.username} onChange={(e) => set('username', e.target.value)} required autoComplete="off" /></label>
        <label>Senha<input type="password" value={f.password} onChange={(e) => set('password', e.target.value)} required autoComplete="new-password" /></label>
        <label>Execuções simultâneas<input type="number" min={1} max={100} value={f.maxConcurrent} onChange={(e) => set('maxConcurrent', Number(e.target.value))} /></label>
        <label className="check"><input type="checkbox" checked={f.trustServerCertificate} onChange={(e) => set('trustServerCertificate', e.target.checked)} /> Confiar no certificado do servidor</label>
        <div><button className="btn primary">Cadastrar</button></div>
      </form>
      <div className="card table-card table-scroll">
        {!rows ? <Skeleton rows={3} cols={4} /> : rows.length === 0 ? <EmptyState icon="database" title="Nenhuma conexão ainda">Cadastre o primeiro banco de dados no formulário acima.</EmptyState> : <table>
          <thead><tr><th>Nome</th><th>Banco</th><th>Servidor</th><th>Usuário</th><th>Limite</th><th>Teste</th><th /></tr></thead>
          <tbody>
            {rows?.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td><td>{c.dialect}</td><td>{c.host}:{c.port}/{c.database}</td><td>{c.username}</td><td>{c.maxConcurrent}</td>
                <td><button className="btn small" onClick={() => test(c)}><Icon name="plug" size={14} />Testar</button> <span className={`small ${result[c.id]?.startsWith("✓") ? "ok-text" : result[c.id]?.startsWith("✗") ? "err-text" : "muted"}`}>{result[c.id]}</span></td>
                <td className="right"><button className="icon-btn danger" onClick={() => remove(c)} title="Excluir" aria-label={`Excluir ${c.name}`}><Icon name="trash" size={16} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>}
      </div>
    </>
  );
}
