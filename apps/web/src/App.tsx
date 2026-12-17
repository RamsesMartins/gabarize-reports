import { Navigate, NavLink, Outlet, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { Designer } from './designer/Designer';
import { Connections } from './pages/Connections';
import { Datasets } from './pages/Datasets';
import { Login } from './pages/Login';
import { Reports } from './pages/Reports';

function Shell() {
  const { user, logout } = useAuth();
  const tech = user!.role !== 'viewer';
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><span className="logo">G</span> Gabarize Reports</div>
        {tech && (
          <nav>
            <NavLink to="/reports">Relatórios</NavLink>
            <NavLink to="/datasets">Datasets</NavLink>
            <NavLink to="/connections">Conexões</NavLink>
          </nav>
        )}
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

function Home() {
  const { user } = useAuth();
  if (user!.role !== 'viewer') return <Navigate to="/reports" replace />;
  return (
    <div className="card empty">
      <h2>Catálogo de relatórios</h2>
      <p className="muted">A execução pelos usuários (escolher o relatório, preencher os parâmetros e baixar) é a próxima etapa do projeto.</p>
    </div>
  );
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
          <Route index element={<Home />} />
          <Route element={<Private tech />}>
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
