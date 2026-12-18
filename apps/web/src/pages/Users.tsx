import { useEffect, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { api, errorText, type UserRow } from '../api';
import { useAuth } from '../auth';
import { Icon } from '../components/Icon';
import { Alert, PageHead, Skeleton, useToast } from '../components/feedback';
import { Modal } from '../designer/ui';

const ROLE: Record<UserRow['role'], string> = { admin: 'Administrador', designer: 'TI (cria relatórios)', viewer: 'Usuário (executa)' };

export function Users() {
  const { user } = useAuth();
  return user!.role === 'admin' ? <UsersAdmin /> : <Navigate to="/" replace />;
}

function UsersAdmin() {
  const toast = useToast();
  const { user: me } = useAuth();
  const [rows, setRows] = useState<UserRow[] | null>(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<UserRow | null>(null);
  const [f, setF] = useState({ name: '', email: '', password: '', role: 'viewer' as UserRow['role'] });
  const load = () => api.get<UserRow[]>('/users').then(setRows).catch((e) => setError(errorText(e)));
  useEffect(() => { void load(); }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault(); setError('');
    try { await api.post('/users', f); toast(`Usuário ${f.name} criado`); setF({ name: '', email: '', password: '', role: 'viewer' }); await load(); } catch (err) { setError(errorText(err)); }
  };

  return (
    <>
      <PageHead title="Usuários" subtitle="Quem acessa o sistema e com qual perfil." />
      {error && <Alert>{error}</Alert>}
      <form className="card form-grid" onSubmit={create}>
        <div className="card-title" style={{ gridColumn: "1/-1" }}><Icon name="plus" size={18} /><h3>Novo usuário</h3></div>
        <label>Nome<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
        <label>E-mail<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></label>
        <label>Senha inicial<input type="password" minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required autoComplete="new-password" /></label>
        <label>Perfil
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as UserRow['role'] })}>
            {(Object.keys(ROLE) as UserRow['role'][]).map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
          </select>
        </label>
        <div><button className="btn primary">Criar usuário</button></div>
      </form>
      <div className="card table-card table-scroll">
        {!rows ? <Skeleton rows={4} cols={4} /> : <table>
          <thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Situação</th><th /></tr></thead>
          <tbody>
            {rows?.map((u) => (
              <tr key={u.id}>
                <td>{u.name}{u.id === me!.id && <span className="muted small"> (você)</span>}</td><td>{u.email}</td><td>{ROLE[u.role]}</td>
                <td>{u.active ? <span className="badge ok">ativo</span> : <span className="badge">desativado</span>}</td>
                <td className="right"><button className="icon-btn" onClick={() => setEdit(u)} title="Editar" aria-label={`Editar ${u.name}`}><Icon name="edit" size={16} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>}
      </div>
      {edit && <EditUser user={edit} self={edit.id === me!.id} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); toast('Usuário atualizado'); await load(); }} />}
    </>
  );
}

function EditUser({ user, self, onClose, onSaved }: { user: UserRow; self: boolean; onClose(): void; onSaved(): void }) {
  const [name, setName] = useState(user.name);
  const [role, setRole] = useState(user.role);
  const [active, setActive] = useState(user.active);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const save = async (e: FormEvent) => {
    e.preventDefault(); setError('');
    try { await api.patch(`/users/${user.id}`, { name, role, active, ...(password ? { password } : {}) }); onSaved(); } catch (err) { setError(errorText(err)); }
  };
  return (
    <Modal title={`Editar ${user.email}`} onClose={onClose} width={460}>
      <form className="modal-body" onSubmit={save}>
        <label>Nome<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
        <label>Perfil
          <select value={role} disabled={self} onChange={(e) => setRole(e.target.value as UserRow['role'])}>
            {(Object.keys(ROLE) as UserRow['role'][]).map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={active} disabled={self} onChange={(e) => setActive(e.target.checked)} /> Conta ativa</label>
        <label>Nova senha <span className="muted small">(deixe em branco para manter)</span>
          <input type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </label>
        {error && <Alert>{error}</Alert>}
        <div className="modal-actions"><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary">Salvar</button></div>
      </form>
    </Modal>
  );
}
