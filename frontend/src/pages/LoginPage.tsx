import { useState, type FormEvent } from 'react';
import { AlertCircle, BookOpen, KeyRound, LogIn, User } from 'lucide-react';
import { useAuth } from '../auth';
import RavenMark from '../components/RavenMark';
import DocLink from '../components/DocLink';

export default function LoginPage() {
  const { login } = useAuth();
  const [loginName, setLoginName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!loginName.trim() || !password) { setError('Veuillez saisir votre login et votre mot de passe.'); return; }
    setBusy(true);
    setError('');
    try {
      await login(loginName.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand-mark"><RavenMark size={44} /></div>
          <h1>HUGGINN</h1>
          <p>Votre table, votre histoire</p>
        </div>
        <form onSubmit={submit} className="auth-form">
          <h2>Connexion</h2>
          <label>
            <span>Login</span>
            <div className="auth-input"><User size={16} /><input value={loginName} onChange={(e) => setLoginName(e.target.value)} placeholder="votre-login" autoComplete="username" autoFocus /></div>
          </label>
          <label>
            <span>Mot de passe</span>
            <div className="auth-input"><KeyRound size={16} /><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" /></div>
          </label>
          {error && <p className="auth-error"><AlertCircle size={15} />{error}</p>}
          <button type="submit" className="primary-button auth-submit" disabled={busy}>
            <LogIn size={16} />{busy ? 'Connexion…' : 'Se connecter'}
          </button>
        </form>
        <p className="auth-hint">Les comptes sont créés par le Maître du jeu. Le compte administrateur est défini au premier démarrage du serveur.</p>
        <DocLink to="/docs" newTab className="auth-documentation-link"><BookOpen size={14} />Consulter la documentation</DocLink>
      </div>
    </div>
  );
}
