import { Navigate, NavLink, Outlet, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { Designer } from './designer/Designer';
import { Catalog } from './pages/Catalog';
import { Connections } from './pages/Connections';
import { Datasets } from './pages/Datasets';
import { Login } from './pages/Login';
import { Executions } from './pages/Executions';
import { Reports } from './pages/Reports';
import { Run } from './pages/Run';
import { Users } from './pages/Users';

function Shell() {
  const { user, logout } = useAuth();
  const tech = user!.role !== 'viewer';
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><span className="logo">G</span> Gabarize Reports</div>
        <nav>
          <NavLink to="/" end>Catálogo</NavLink>
          <NavLink to="/executions">{tech ? 'Execuções' : 'Minhas execuções'}</NavLink>
          {tech && <>
            <span className="nav-sep" />
            <NavLink to="/reports">Designer</NavLink>
            <NavLink to="/datasets">Datasets</NavLink>
            <NavLink to="/connections">Conexões</NavLink>
          </>}
          {user!.role === 'admin' && <NavLink to="/users">Usuários</NavLink>}
        </nav>
        <div className="spacer" />
        <span className="muted">{user!.name} · {user!.role === 'admin' ? 'Administrador' : user!.role === 'designer' ? 'TI' : 'Usuário'}</span>
        <button className="btn ghost" onClick={logout}>Sair</button>
      </header>
      <main className="page"><Outlet /></main>
    </div>
  );
}

function Private({ tech }: { tech?: boolean }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="center muted">Carregando…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (tech && user.role === 'viewer') return <Navigate to="/" replace />;
  return <Outlet />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Private tech />}>
        <Route path="/designer/:id" element={<Designer />} />
      </Route>
      <Route element={<Private />}>
        <Route element={<Shell />}>
          <Route index element={<Catalog />} />
          <Route path="/run/:id" element={<Run />} />
          <Route path="/executions" element={<Executions />} />
          <Route element={<Private tech />}>
            <Route path="/users" element={<Users />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/datasets" element={<Datasets />} />
            <Route path="/connections" element={<Connections />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
