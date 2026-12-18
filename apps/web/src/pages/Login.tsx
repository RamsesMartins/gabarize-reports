import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { errorText } from '../api';
import { useAuth } from '../auth';
import { Icon } from '../components/Icon';
import { Alert } from '../components/feedback';

export function Login() {
  const { user, login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { await login(email.trim(), password); } catch (err) { setError(errorText(err)); setPassword(''); } finally { setBusy(false); }
  };

  return (
    <div className="login">
      <form className="card login-card" onSubmit={submit}>
        <img src="/logo.png" alt="Gabarize Reports" className="login-logo" width="900" height="263" />
        <p className="muted center-text" style={{ margin: 0 }}>Entre para consultar e gerar seus relatórios.</p>
        <label>E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" placeholder="nome@empresa.com.br" autoFocus required /></label>
        <label>Senha
          <span className="input-suffix">
            <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            <button type="button" className="icon-btn" onClick={() => setShow(!show)} aria-label={show ? 'Ocultar senha' : 'Mostrar senha'} title={show ? 'Ocultar senha' : 'Mostrar senha'}><Icon name={show ? 'eyeOff' : 'eye'} size={17} /></button>
          </span>
        </label>
        {error && <Alert>{error}</Alert>}
        <button className="btn primary" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
        <p className="login-foot">Esqueceu a senha? Fale com o setor de TI.</p>
      </form>
    </div>
  );
}
