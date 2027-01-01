import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Check, KeyRound, LogIn, Swords, User, UserPlus } from 'lucide-react';
import { getInviteInfo, loginWithInvite, redeemInvite, registerWithInvite, storeToken, type InviteInfo, type InviteRedeemResult } from '../api';
import { useAuth } from '../auth';
import { navigate } from '../router';

type Mode = 'login' | 'register';

/**
 * Page publique d'invitation (/invite/:token).
 * Le visiteur peut créer un compte ou se connecter ; dans les deux cas il est
 * associé automatiquement à la campagne cible et reçoit le personnage prévu
 * par le MJ (s'il n'en avait pas déjà un).
 */
export default function InvitePage({ token }: { token: string }) {
  const { status, user, refreshCampaigns } = useAuth();
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState<Mode>('login');
  const [loginName, setLoginName] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [registerLogin, setRegisterLogin] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [registerPasswordConfirm, setRegisterPasswordConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [createdCredentials, setCreatedCredentials] = useState<{ login: string; password: string; campaignId: string } | null>(null);

  useEffect(() => {
    let disposed = false;
    getInviteInfo(token)
      .then((info) => { if (!disposed) setInvite(info); })
      .catch((err) => { if (!disposed) setLoadError(err instanceof Error ? err.message : 'Lien invalide.'); });
    return () => { disposed = true; };
  }, [token]);

  const finish = useCallback(async (result: InviteRedeemResult) => {
    if (result.token) storeToken(result.token);
    await refreshCampaigns().catch(() => undefined);
    if (result.generatedPassword && result.user) {
      // Mot de passe généré par le serveur : on l'affiche et on attend que
      // l'utilisateur l'ait noté avant de le rediriger vers la campagne.
      setCreatedCredentials({ login: result.user.login, password: result.generatedPassword, campaignId: result.campaignId });
      return;
    }
    navigate(`/campaign/${encodeURIComponent(result.campaignId)}`);
  }, [refreshCampaigns]);

  const submitLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (!loginName.trim() || !password) { setError('Veuillez saisir votre login et votre mot de passe.'); return; }
    setBusy(true);
    setError('');
    try {
      await finish(await loginWithInvite(token, { login: loginName.trim(), password }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion impossible.');
    } finally {
      setBusy(false);
    }
  };

  const submitRegister = async (event: FormEvent) => {
    event.preventDefault();
    if (!displayName.trim()) { setError('Veuillez saisir votre nom affiché.'); return; }
    if (registerPassword.length < 4) { setError('Le mot de passe doit contenir au moins 4 caractères.'); return; }
    if (registerPassword !== registerPasswordConfirm) { setError('Les deux mots de passe ne correspondent pas.'); return; }
    setBusy(true);
    setError('');
    try {
      await finish(await registerWithInvite(token, {
        displayName: displayName.trim(),
        login: registerLogin.trim() || undefined,
        password: registerPassword,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Création impossible.');
    } finally {
      setBusy(false);
    }
  };

  const joinAsCurrentUser = async () => {
    setBusy(true);
    setError('');
    try {
      await finish(await redeemInvite(token));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Association impossible.');
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return <div className="auth-page"><div className="auth-card">
      <div className="auth-brand"><div className="brand-mark"><span className="brand-raven">◆</span><span className="brand-mark-small">✦</span></div><h1>HUGGINN</h1></div>
      <p className="auth-error"><AlertCircle size={15} />{loadError}</p>
      <p className="auth-hint">Ce lien d'invitation est invalide, a été régénéré ou révoqué par le Maître du jeu. Demandez-lui un nouveau lien.</p>
      <button className="secondary-button" onClick={() => navigate('/')}>Retour à l'accueil</button>
    </div></div>;
  }

  if (!invite) {
    return <div className="auth-page"><div className="auth-card"><p>Chargement de l'invitation…</p></div></div>;
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand-mark"><span className="brand-raven">◆</span><span className="brand-mark-small">✦</span></div>
          <h1>HUGGINN</h1>
          <p>Votre table, votre histoire</p>
        </div>

        <div className="invite-campaign-banner">
          <Swords size={20} />
          <div>
            <span>Invitation à rejoindre</span>
            <strong>{invite.campaignName}</strong>
            {invite.createCharacter && invite.templateName && <small>Un personnage « {invite.templateName} » sera créé pour vous à votre arrivée.</small>}
          </div>
        </div>

        {createdCredentials ? <div className="admin-credentials">
          <KeyRound size={18} />
          <div>
            <strong>Votre compte est créé !</strong>
            <p>Login : <code>{createdCredentials.login}</code> · Mot de passe : <code>{createdCredentials.password}</code></p>
            <span>Notez ces identifiants : le mot de passe ne sera plus affiché.</span>
          </div>
          <button className="primary-button compact" onClick={() => navigate(`/campaign/${encodeURIComponent(createdCredentials.campaignId)}`)}>
            Continuer vers la campagne
          </button>
        </div> : status === 'authenticated' && user ? <div className="invite-join-current">
          <p>Vous êtes connecté en tant que <strong>{user.displayName}</strong>.</p>
          {error && <p className="auth-error"><AlertCircle size={15} />{error}</p>}
          <button className="primary-button auth-submit" onClick={() => void joinAsCurrentUser()} disabled={busy}>
            <Check size={16} />{busy ? 'Association…' : `Rejoindre « ${invite.campaignName} »`}
          </button>
          <button className="text-button" onClick={() => { storeToken(''); window.location.reload(); }}>Utiliser un autre compte</button>
        </div> : <>
          <nav className="admin-tabs invite-mode-tabs">
            <button className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); }}><LogIn size={15} />J'ai un compte</button>
            <button className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setError(''); }}><UserPlus size={15} />Créer un compte</button>
          </nav>

          {mode === 'login' ? <form onSubmit={submitLogin} className="auth-form">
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
              <LogIn size={16} />{busy ? 'Connexion…' : 'Se connecter et rejoindre'}
            </button>
          </form> : <form onSubmit={submitRegister} className="auth-form">
            <label>
              <span>Nom affiché</span>
              <div className="auth-input"><User size={16} /><input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="ex. Léa Martin" autoFocus /></div>
            </label>
            <label>
              <span>Login <em className="auth-optional">(optionnel, généré si vide)</em></span>
              <div className="auth-input"><User size={16} /><input value={registerLogin} onChange={(e) => setRegisterLogin(e.target.value)} placeholder="votre-login" autoComplete="username" /></div>
            </label>
            <label>
              <span>Mot de passe</span>
              <div className="auth-input"><KeyRound size={16} /><input type="password" value={registerPassword} onChange={(e) => setRegisterPassword(e.target.value)} placeholder="4 caractères minimum" autoComplete="new-password" /></div>
            </label>
            <label>
              <span>Confirmer le mot de passe</span>
              <div className="auth-input"><KeyRound size={16} /><input type="password" value={registerPasswordConfirm} onChange={(e) => setRegisterPasswordConfirm(e.target.value)} placeholder="••••••••" autoComplete="new-password" /></div>
            </label>
            {error && <p className="auth-error"><AlertCircle size={15} />{error}</p>}
            <button type="submit" className="primary-button auth-submit" disabled={busy}>
              <UserPlus size={16} />{busy ? 'Création…' : 'Créer mon compte et rejoindre'}
            </button>
          </form>}
        </>}
      </div>
    </div>
  );
}
