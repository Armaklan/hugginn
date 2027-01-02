import { AlertCircle, ShieldX } from 'lucide-react';
import { useEffect } from 'react';
import { AuthProvider, useAuth } from './auth';
import { navigate, useRoute } from './router';
import { applyTheme, DEFAULT_THEME } from './themes';
import LoginPage from './pages/LoginPage';
import CampaignSelectPage from './pages/CampaignSelectPage';
import AdminPage from './pages/AdminPage';
import InvitePage from './pages/InvitePage';
import HugginnApp from './HugginnApp';
import CharacterPopoutPage from './pages/CharacterPopoutPage';
import JournalPopoutPage from './pages/JournalPopoutPage';
import DocumentationPage from './pages/DocumentationPage';
import RavenMark from './components/RavenMark';

function LoadingScreen() {
  return <div className="app-loading"><div className="loading-brand"><RavenMark size={48} /><h1>HUGGINN</h1></div><p>Ouverture de votre table…</p><div className="loading-line"><span /></div></div>;
}

function Root() {
  const { status, user, campaigns } = useAuth();
  const route = useRoute();
  // Hors campagne (connexion, choix de campagne, admin, invitation), l'interface
  // reste au thème standard ; les pages de campagne appliquent le leur.
  const inCampaign = route.name === 'campaign' || route.name === 'character' || route.name === 'journal';
  useEffect(() => {
    if (!inCampaign) applyTheme(DEFAULT_THEME);
  }, [inCampaign]);

  // Documentation publique : elle reste accessible pendant le chargement de
  // la session et aux visiteurs anonymes.
  if (route.name === 'docs') return <DocumentationPage slug={route.slug} />;

  if (status === 'loading') return <LoadingScreen />;

  // Page d'invitation : accessible à tous, connectés ou non.
  if (route.name === 'invite') return <InvitePage token={route.token} />;

  if (status === 'anonymous' || !user) return <LoginPage />;

  if (route.name === 'admin') {
    return user.role === 'admin' ? <AdminPage /> : <CampaignSelectPage />;
  }

  if (route.name === 'campaign' || route.name === 'character' || route.name === 'journal') {
    // Liens fixes : accessibles une fois authentifié ET autorisé.
    // Everyone (y compris l'admin) ne voit que les campagnes dont il est membre ou MJ.
    const allowed = campaigns.some((c) => c.id === route.campaignId);
    if (!allowed) {
      return (
        <div className="auth-page"><div className="auth-card">
          <p className="auth-error"><ShieldX size={18} />Vous n'avez pas accès à cette campagne.</p>
          <p className="auth-hint">Seules les campagnes qui vous ont été associées par le Maître du jeu apparaissent ici. Aucune information sur les autres campagnes n'est accessible.</p>
          <button className="primary-button" onClick={() => navigate('/')}><AlertCircle size={15} />Retour à mes campagnes</button>
        </div></div>
      );
    }
    if (route.name === 'character') {
      return <CharacterPopoutPage key={`${route.campaignId}:${route.characterId}`} roomId={route.campaignId} characterId={route.characterId} user={user} />;
    }
    if (route.name === 'journal') {
      return <JournalPopoutPage key={`${route.campaignId}:${route.noteId}`} roomId={route.campaignId} noteId={route.noteId} user={user} />;
    }
    return <HugginnApp key={route.campaignId} roomId={route.campaignId} user={user} onExit={() => navigate('/')} onAdmin={user.role === 'admin' ? () => navigate('/admin') : undefined} />;
  }

  return <CampaignSelectPage />;
}

export default function App() {
  return <AuthProvider><Root /></AuthProvider>;
}
