import type { LucideIcon } from 'lucide-react';
import { BookOpen, ChevronDown, ChevronRight, CircleHelp, Dices, Folder, LayoutDashboard, Library, Plus, Settings, Sparkles, Users } from 'lucide-react';
import type { Presence, RoomState } from '../types';

export type View = 'board' | 'characters' | 'journal' | 'library';

interface SidebarProps {
  room: RoomState;
  view: View;
  onView: (view: View) => void;
  presence: Presence[];
  onInvite: () => void;
  onNotify: (text: string) => void;
}

const navigation: { id: View; label: string; icon: LucideIcon; shortcut?: string }[] = [
  { id: 'board', label: 'Table de jeu', icon: LayoutDashboard, shortcut: '⌘ 1' },
  { id: 'characters', label: 'Personnages', icon: Users, shortcut: '⌘ 2' },
  { id: 'journal', label: 'Journal de campagne', icon: BookOpen },
  { id: 'library', label: 'Bibliothèque', icon: Library },
];

export default function Sidebar({ room, view, onView, presence, onInvite, onNotify }: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand" onClick={() => onView('board')} role="button" tabIndex={0}>
        <div className="brand-mark"><span className="brand-raven">◆</span><span className="brand-mark-small">✦</span></div>
        <div><div className="brand-name">HUGGINN</div><div className="brand-tagline">VOTRE TABLE, VOTRE HISTOIRE</div></div>
      </div>

      <button className="campaign-switch" onClick={() => onNotify('Une seule campagne est disponible dans cette démo.')}>
        <div className="campaign-thumb"><span>♜</span></div>
        <div className="campaign-switch-copy"><span className="eyebrow">CAMPAGNE EN COURS</span><strong>{room.name}</strong></div>
        <ChevronDown size={15} />
      </button>

      <nav className="main-nav" aria-label="Navigation principale">
        <div className="nav-label">TABLE DE JEU</div>
        {navigation.map((item) => {
          const Icon = item.icon;
          return <button key={item.id} className={`nav-item ${view === item.id ? 'active' : ''}`} onClick={() => onView(item.id)}>
            <Icon size={18} strokeWidth={1.8} /><span>{item.label}</span>{item.shortcut && <kbd>{item.shortcut}</kbd>}
          </button>;
        })}
      </nav>

      <div className="sidebar-section campaigns-section">
        <div className="nav-label nav-label-row"><span>VOS CAMPAGNES</span><button className="icon-button tiny" title="Nouvelle campagne" onClick={() => onNotify('La création de campagne arrive dans la prochaine version.')}><Plus size={14} /></button></div>
        <button className="campaign-link selected" onClick={() => onView('board')}><span className="campaign-dot purple" /><span>Les Brumes d’Aldor</span><span className="campaign-count">4</span></button>
        <button className="campaign-link" onClick={() => onNotify('Cette campagne sera bientôt disponible.')}><span className="campaign-dot green" /><span>Les Chroniques d’Eryn</span><ChevronRight size={13} /></button>
        <button className="campaign-link muted" onClick={() => onNotify('Cette campagne est archivée.')}><span className="campaign-dot orange" /><span>La Dernière Lueur</span><span className="archive-label">ARCHIVÉE</span></button>
      </div>

      <div className="sidebar-spacer" />
      <div className="sidebar-quick-card">
        <div className="quick-card-icon"><Dices size={19} /></div>
        <div><strong>Un jet de dés ?</strong><p>La Fortune sourit aux audacieux.</p></div>
        <button onClick={() => { onView('board'); onNotify('Utilisez le lanceur de dés à droite de la table.'); }}><ChevronRight size={15} /></button>
      </div>
      <button className="invite-sidebar" onClick={onInvite}><Users size={16} /><span>Inviter des joueurs</span><span className="invite-plus">+</span></button>
      <div className="sidebar-footer">
        <button className="profile-button" onClick={() => onNotify('Profil d’Armand · Maître du jeu')}>
          <div className="avatar avatar-armand">A<span className="online-dot" /></div>
          <div><strong>Armand</strong><span>Maître du jeu</span></div>
          <Settings size={16} />
        </button>
        <button className="help-button" onClick={() => onNotify('Astuce : glissez une image directement sur la carte.')}><CircleHelp size={15} /><span>Aide & raccourcis</span><span>?</span></button>
      </div>
    </aside>
  );
}
