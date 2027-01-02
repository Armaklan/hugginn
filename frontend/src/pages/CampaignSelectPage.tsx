import { BookOpen, ChevronRight, Crown, LogOut, Shield, Swords } from 'lucide-react';
import { useAuth } from '../auth';
import { navigate } from '../router';
import RavenMark from '../components/RavenMark';
import DocLink from '../components/DocLink';

export default function CampaignSelectPage() {
  const { user, campaigns, logout } = useAuth();

  return (
    <div className="auth-page">
      <div className="campaign-select">
        <header className="campaign-select-header">
          <div className="auth-brand compact">
            <div className="brand-mark"><RavenMark size={36} /></div>
            <h1>HUGGINN</h1>
          </div>
          <div className="campaign-select-user">
            <span>Bonjour, <strong>{user?.displayName}</strong></span>
            <DocLink to="/docs" newTab className="secondary-button compact"><BookOpen size={14} />Documentation</DocLink>
            {user?.role === 'admin' && <button className="secondary-button compact" onClick={() => navigate('/admin')}><Shield size={15} />Administration</button>}
            <button className="icon-button" title="Se déconnecter" onClick={() => logout()}><LogOut size={17} /></button>
          </div>
        </header>

        <h2>Choisissez votre campagne</h2>
        {campaigns.length === 0 ? (
          <div className="campaign-empty">
            <Swords size={32} />
            <p>Aucune campagne ne vous a encore été associée.</p>
            <span>Contactez le Maître du jeu pour obtenir l'accès à une table.</span>
          </div>
        ) : (
          <div className="campaign-grid">
            {campaigns.map((campaign) => (
              <button key={campaign.id} className="campaign-card" onClick={() => navigate(`/campaign/${campaign.id}`)}>
                <div className="campaign-card-thumb"><Swords size={26} /></div>
                <div className="campaign-card-copy">
                  <strong>{campaign.name}</strong>
                  <span>/{campaign.id}</span>
                </div>
                {campaign.isGm && <span className="campaign-card-gm" title="Vous êtes le Maître du jeu de cette campagne"><Crown size={12} />MJ</span>}
                <ChevronRight size={18} />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
