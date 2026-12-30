import { useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { LucideIcon } from 'lucide-react';
import { BookOpen, Dices, History, LogOut, Map, MessageSquare, RotateCcw, Search, Send, Shield, Sparkles, UserPlus, Users, UsersRound, X, ChevronRight } from 'lucide-react';
import type { Character, Presence, RoomState, User } from '../types';
import type { NotePayload } from '../api';
import { clampPanelRect, loadPanelLayouts, movePanelRect, resizePanelRect, savePanelLayouts, type PanelId, type PanelLayoutMap, type PanelRect } from '../panelLayout';
import ScenePanel from './ScenePanel';
import JournalPanel from './JournalPanel';

export type RailPanel = PanelId;

interface DragSession {
  mode: 'move' | 'resize';
  panelId: PanelId;
  pointerId: number;
  startX: number;
  startY: number;
  rect: PanelRect;
  containerWidth: number;
  containerHeight: number;
}

interface GameRailProps {
  room: RoomState;
  user: User;
  presence: Presence[];
  self: Presence | null;
  connected: boolean;
  activePanel: RailPanel | null;
  onPanel: (panel: RailPanel | null) => void;
  onRoll: (formula: string) => void;
  onSendMessage: (text: string) => void;
  onOpenCharacter: (id: string) => void;
  onInvite: () => void;
  onSaveNote: (note: NotePayload) => void;
  onDeleteNote: (id: string) => void;
  onJoinScene: (sceneId: string) => void;
  onCreateScene: () => void;
  onEditScene: (sceneId: string) => void;
  onActivateScene: (sceneId: string) => void;
  onSceneSettings: () => void;
  onSearch: () => void;
  onExit: () => void;
  onAdmin?: () => void;
}

const dice = [4, 6, 8, 10, 12, 20, 100];
const time = (value: string) => new Date(value).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

const tabs: { id: RailPanel; label: string; icon: LucideIcon }[] = [
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'dice', label: 'Tour à dés', icon: Dices },
  { id: 'characters', label: 'Personnages', icon: Users },
  { id: 'journal', label: 'Journal', icon: BookOpen },
  { id: 'scenes', label: 'Scène', icon: Map },
  { id: 'players', label: 'Joueurs', icon: UsersRound },
];

function CharacterRow({ character, onOpen }: { character: Character; onOpen: () => void }) {
  const hpPercent = Math.max(0, Math.min(100, (character.hp / character.maxHp) * 100));
  return <button className="character-row" onClick={onOpen}>
    <div className="character-avatar-wrap"><img src={character.avatar} alt="" className="character-avatar" /><span className="character-level">{character.level}</span></div>
    <div className="character-row-main"><div className="character-row-title"><strong>{character.name}</strong><ChevronRight size={13} /></div><span className="character-class">{character.class} <i>·</i> {character.player}</span><div className="hp-line"><div className="hp-track"><span style={{ width: `${hpPercent}%`, background: character.color }} /></div><span>{character.hp}<small> / {character.maxHp} PV</small></span></div></div>
  </button>;
}

function ChatPanel({ room, onSendMessage }: { room: RoomState; onSendMessage: (text: string) => void }) {
  const [message, setMessage] = useState('');
  const submitMessage = (event: FormEvent) => { event.preventDefault(); if (!message.trim()) return; onSendMessage(message.trim()); setMessage(''); };
  return <div className="chat-panel">
    <div className="chat-messages">{room.messages.map((item) => <div className="chat-message" key={item.id}><img src={item.avatar || '/avatars/lyra.svg'} alt="" /><div><div className="chat-message-meta"><strong style={{ color: item.color }}>{item.author}</strong><time>{time(item.createdAt)}</time></div><p>{item.text}</p></div></div>)}{room.rolls.slice(-3).reverse().map((roll) => <div className="chat-roll" key={roll.id}><Dices size={15} /><span><strong>{roll.author}</strong> a lancé <b>{roll.formula}</b></span><strong className="chat-roll-total">{roll.total}</strong></div>)}</div>
    <form className="chat-composer" onSubmit={submitMessage}><textarea value={message} onChange={(event) => setMessage(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submitMessage(event); } }} placeholder="Écrire un message…" rows={2} /><div><span>Entrée pour envoyer</span><button type="submit" disabled={!message.trim()}><Send size={15} /></button></div></form>
  </div>;
}

function DicePanel({ room, onRoll }: { room: RoomState; onRoll: (formula: string) => void }) {
  const [formula, setFormula] = useState('1d20 + 5');
  const [showHistory, setShowHistory] = useState(false);
  const lastRoll = room.rolls[room.rolls.length - 1];
  const submitRoll = (event?: FormEvent) => { event?.preventDefault(); if (formula.trim()) onRoll(formula.trim()); };
  return <div className="right-panel-scroll">
    <section className="panel-section dice-section">
      <div className="panel-heading"><span><Dices size={14} /> LANCEUR DE DÉS</span><button className={`icon-button tiny ${showHistory ? 'active' : ''}`} title="Historique des jets" onClick={() => setShowHistory(!showHistory)}><History size={15} /></button></div>
      <div className="dice-quick-grid">{dice.map((value) => <button key={value} onClick={() => { setFormula(`1d${value}`); onRoll(`1d${value}`); }} className={value === 20 ? 'd20' : ''}><span className={`die-shape die-${value}`}>{value === 20 ? '⬡' : value === 100 ? '⬢' : '◇'}</span><span>d{value}</span></button>)}</div>
      <form className="dice-form" onSubmit={submitRoll}><input value={formula} onChange={(event) => setFormula(event.target.value)} aria-label="Formule de dés" spellCheck={false} /><button type="submit" className="roll-button"><Dices size={16} />Lancer</button></form>
      <div className="dice-form-hint">Ex. <button type="button" onClick={() => setFormula('2d6 + 3')}>2d6 + 3</button> · <button type="button" onClick={() => setFormula('1d20 + 5')}>1d20 + 5</button></div>
      {lastRoll && !showHistory && <div className="last-roll" key={lastRoll.id}><div className="last-roll-top"><span>DERNIER JET</span><span>{lastRoll.author}</span></div><div className="last-roll-result"><strong>{lastRoll.total}</strong><div><span>{lastRoll.formula}</span><small>[{lastRoll.results.join(', ')}]{lastRoll.modifier ? ` ${lastRoll.modifier > 0 ? '+' : ''}${lastRoll.modifier}` : ''}</small></div><Sparkles size={17} /></div></div>}
      {showHistory && <div className="roll-history">{room.rolls.slice().reverse().slice(0, 12).map((roll) => <div className="roll-history-row" key={roll.id}><img src={roll.avatar} alt="" /><div><strong>{roll.author}</strong><span>{roll.formula}</span></div><b>{roll.total}</b></div>)}{room.rolls.length === 0 && <p className="empty-copy">Aucun jet pour le moment.</p>}</div>}
    </section>
    <div className="panel-footnote"><span className="status-dot online" />Les jets sont visibles par toute la table</div>
  </div>;
}

function CharactersPanel({ room, connected, presence, onOpenCharacter }: { room: RoomState; connected: boolean; presence: Presence[]; onOpenCharacter: (id: string) => void }) {
  return <div className="right-panel-scroll">
    <section className="panel-section adventurers-section">
      <div className="panel-heading"><span>LES AVENTURIERS <b>{room.characters.length}</b></span></div>
      <div className="presence-summary"><div className="avatar-stack small">{room.characters.slice(0, 4).map((character) => <img key={character.id} src={character.avatar} alt={character.name} />)}</div><span><i className={`status-dot ${connected ? 'online' : ''}`} />{connected ? `${Math.max(1, presence.length)} connecté${presence.length > 1 ? 's' : ''}` : 'Connexion…'}</span><span className="presence-label">à la table</span></div>
      <div className="character-list">{room.characters.map((character) => <CharacterRow key={character.id} character={character} onOpen={() => onOpenCharacter(character.id)} />)}</div>
      {room.characters.length === 0 && <p className="empty-copy">Aucun personnage dans cette campagne.</p>}
    </section>
  </div>;
}

function PlayersPanel({ room, presence, self, connected, onInvite }: { room: RoomState; presence: Presence[]; self: Presence | null; connected: boolean; onInvite: () => void }) {
  return <div className="right-panel-scroll">
    <section className="panel-section">
      <div className="panel-heading"><span>JOUEURS CONNECTÉS <b>{presence.length}</b></span></div>
      <div className="presence-summary"><span><i className={`status-dot ${connected ? 'online' : ''}`} />{connected ? 'En direct' : 'Hors ligne'}</span></div>
      <div className="players-list">
        {presence.map((player) => <div className="player-row" key={player.id}>
          <img src={player.avatar} alt="" style={{ borderColor: player.color }} />
          <div><strong>{player.name}{self && player.id === self.id ? ' (vous)' : ''}</strong><span>{player.role}</span></div>
          <i className="status-dot online" />
        </div>)}
        {presence.length === 0 && <p className="empty-copy">Personne d'autre n'est connecté pour le moment.</p>}
      </div>
      <button className="primary-button players-invite" onClick={onInvite}><UserPlus size={15} />Inviter des joueurs</button>
      <p className="players-hint">{room.name} · {room.characters.length} personnage{room.characters.length > 1 ? 's' : ''} dans la campagne</p>
    </section>
  </div>;
}

export default function GameRail({ room, user, presence, self, connected, activePanel, onPanel, onRoll, onSendMessage, onOpenCharacter, onInvite, onSaveNote, onDeleteNote, onJoinScene, onCreateScene, onEditScene, onActivateScene, onSceneSettings, onSearch, onExit, onAdmin }: GameRailProps) {
  const activeTab = tabs.find((tab) => tab.id === activePanel) || null;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const sessionRef = useRef<DragSession | null>(null);
  const [dragging, setDragging] = useState(false);
  const [layouts, setLayouts] = useState<PanelLayoutMap>(() =>
    loadPanelLayouts(typeof localStorage === 'undefined' ? { getItem: () => null } : localStorage, user.id));
  const customRect = activePanel ? layouts[activePanel] : undefined;

  useEffect(() => {
    if (typeof localStorage !== 'undefined') savePanelLayouts(localStorage, user.id, layouts);
  }, [layouts, user.id]);

  // Pendant un glissement, ne pas sélectionner le texte de l'interface.
  useEffect(() => {
    if (!dragging) return;
    const previous = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    return () => { document.body.style.userSelect = previous; };
  }, [dragging]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const session = sessionRef.current;
      if (!session || event.pointerId !== session.pointerId) return;
      const dx = event.clientX - session.startX;
      const dy = event.clientY - session.startY;
      const next = session.mode === 'move'
        ? movePanelRect(session.rect, dx, dy, session.containerWidth, session.containerHeight)
        : resizePanelRect(session.rect, dx, dy, session.containerWidth, session.containerHeight);
      setLayouts((current) => ({ ...current, [session.panelId]: next }));
    };
    const onUp = (event: PointerEvent) => {
      if (sessionRef.current?.pointerId === event.pointerId) { sessionRef.current = null; setDragging(false); }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  // Une position sauvegardée sur un grand écran est ramenée dans la fenêtre
  // lorsqu'elle est plus petite (ou après un redimensionnement).
  useEffect(() => {
    if (!activePanel) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    const box = wrap.getBoundingClientRect();
    setLayouts((current) => {
      const rect = current[activePanel];
      if (!rect) return current;
      const clamped = clampPanelRect(rect, box.width, box.height);
      return clamped.x === rect.x && clamped.y === rect.y && clamped.width === rect.width && clamped.height === rect.height
        ? current : { ...current, [activePanel]: clamped };
    });
  }, [activePanel]);

  const beginSession = (mode: 'move' | 'resize', panelId: PanelId, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || sessionRef.current) return;
    const panel = panelRef.current;
    const wrap = wrapRef.current;
    if (!panel || !wrap) return;
    const panelBox = panel.getBoundingClientRect();
    const wrapBox = wrap.getBoundingClientRect();
    sessionRef.current = {
      mode, panelId, pointerId: event.pointerId,
      startX: event.clientX, startY: event.clientY,
      rect: { x: panelBox.left - wrapBox.left, y: panelBox.top - wrapBox.top, width: panelBox.width, height: panelBox.height },
      containerWidth: wrapBox.width, containerHeight: wrapBox.height,
    };
    setDragging(true);
    event.preventDefault();
    // Capture le pointeur : le glissement continue même hors du panneau ou de la fenêtre.
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* pointeur déjà relâché */ }
  };

  const resetLayout = (panelId: PanelId) => setLayouts((current) => {
    const next = { ...current };
    delete next[panelId];
    return next;
  });

  return <div className="game-rail-wrap" ref={wrapRef}>
    {activeTab && <section
      ref={panelRef}
      className={'game-panel' + (dragging ? ' dragging' : '') + (customRect ? ' customized' : '')}
      style={customRect ? { left: customRect.x, top: customRect.y, width: customRect.width, height: customRect.height, right: 'auto', bottom: 'auto' } : undefined}
      aria-label={activeTab.label}
    >
      <header
        className="game-panel-header"
        title="Glisser pour déplacer le panneau"
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest('button')) return;
          beginSession('move', activeTab.id, event);
        }}
      >
        <activeTab.icon size={15} />
        <strong>{activeTab.label}</strong>
        {activeTab.id === 'chat' && <span className="tab-badge">{room.messages.length}</span>}
        {customRect && <button className="icon-button tiny" title="Réinitialiser la position et la taille" onClick={() => resetLayout(activeTab.id)}><RotateCcw size={14} /></button>}
        <button className="icon-button tiny game-panel-close" title="Replier le panneau" onClick={() => onPanel(null)}><X size={15} /></button>
      </header>
      <div className="game-panel-body">
        {activeTab.id === 'chat' && <ChatPanel room={room} onSendMessage={onSendMessage} />}
        {activeTab.id === 'dice' && <DicePanel room={room} onRoll={onRoll} />}
        {activeTab.id === 'characters' && <CharactersPanel room={room} connected={connected} presence={presence} onOpenCharacter={onOpenCharacter} />}
        {activeTab.id === 'journal' && <JournalPanel notes={room.notes ?? []} onSave={onSaveNote} onDelete={onDeleteNote} />}
        {activeTab.id === 'scenes' && <ScenePanel room={room} user={user} presence={presence} onJoinScene={onJoinScene} onCreateScene={onCreateScene} onEditScene={onEditScene} onActivateScene={onActivateScene} onSceneSettings={onSceneSettings} />}
        {activeTab.id === 'players' && <PlayersPanel room={room} presence={presence} self={self} connected={connected} onInvite={onInvite} />}
      </div>
      <div
        className="game-panel-resize"
        title="Glisser pour redimensionner"
        onPointerDown={(event) => { event.stopPropagation(); beginSession('resize', activeTab.id, event); }}
      />
    </section>}
    <nav className="game-rail" aria-label="Menu de la table">
      {tabs.map((tab) => <button
        key={tab.id}
        className={'game-rail-button ' + (activePanel === tab.id ? 'active' : '')}
        title={tab.label}
        aria-label={tab.label}
        aria-pressed={activePanel === tab.id}
        onClick={() => onPanel(activePanel === tab.id ? null : tab.id)}
      >
        <tab.icon size={19} strokeWidth={1.8} />
        {tab.id === 'chat' && room.messages.length > 0 && <span className="game-rail-badge">{room.messages.length}</span>}
      </button>)}
      <span className="game-rail-divider" />
      <button className="game-rail-button" title="Rechercher (Ctrl+Espace)" aria-label="Rechercher" onClick={onSearch}><Search size={18} strokeWidth={1.8} /></button>
      {onAdmin && <button className="game-rail-button" title="Administration" aria-label="Administration" onClick={onAdmin}><Shield size={18} strokeWidth={1.8} /></button>}
      <button className="game-rail-button" title="Quitter la campagne" aria-label="Quitter la campagne" onClick={onExit}><LogOut size={18} strokeWidth={1.8} /></button>
    </nav>
  </div>;
}
