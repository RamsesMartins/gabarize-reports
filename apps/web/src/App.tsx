import { Navigate, NavLink, Outlet, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { Icon, type IconName } from './components/Icon';
import { Skeleton } from './components/feedback';
import { Designer } from './designer/Designer';
import { Catalog } from './pages/Catalog';
import { Connections } from './pages/Connections';
import { Datasets } from './pages/Datasets';
import { Login } from './pages/Login';
import { Executions } from './pages/Executions';
import { Reports } from './pages/Reports';
import { Run } from './pages/Run';
import { Schedules } from './pages/Schedules';
import { Users } from './pages/Users';

const ROLE_LABEL = { admin: 'Administrador', designer: 'TI', viewer: 'Usuário' } as const;

function Nav({ to, icon, children, end }: { to: string; icon: IconName; children: string; end?: boolean }) {
  // sem texto (telas estreitas) o rótulo continua disponível por title/aria-label
  return <NavLink to={to} end={end} title={children} aria-label={children}><Icon name={icon} /><span className="lbl">{children}</span></NavLink>;
}

function Shell() {
  const { user, logout } = useAuth();
  const tech = user!.role !== 'viewer';
  const initials = user!.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><img src="/logo-mark.png" alt="" className="brand-mark" width="30" height="30" /> Gabarize</div>
        <nav aria-label="Principal">
          <Nav to="/" end icon="catalog">Relatórios</Nav>
          <Nav to="/executions" icon="history">{tech ? 'Execuções' : 'Minhas execuções'}</Nav>
          {tech && <>
            <span className="nav-sep" />
            <Nav to="/reports" icon="designer">Designer</Nav>
            <Nav to="/datasets" icon="table">Datasets</Nav>
            <Nav to="/schedules" icon="clock">Agendamentos</Nav>
            <Nav to="/connections" icon="database">Conexões</Nav>
          </>}
          {user!.role === 'admin' && <Nav to="/users" icon="users">Usuários</Nav>}
        </nav>
        <div className="spacer" />
        <div className="userbox">
          <div className="who"><b>{user!.name}</b><span>{ROLE_LABEL[user!.role]}</span></div>
          <span className="avatar" aria-hidden="true">{initials}</span>
          <button className="icon-btn" onClick={logout} title="Sair" aria-label="Sair"><Icon name="logout" /></button>
        </div>
      </header>
      <main className="page"><Outlet /></main>
    </div>
  );
}

function Private({ tech }: { tech?: boolean }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="page"><Skeleton rows={5} /></div>;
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
            <Route path="/schedules" element={<Schedules />} />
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
