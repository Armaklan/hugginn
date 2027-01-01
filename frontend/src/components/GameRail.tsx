import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { BookOpen, Dices, FileJson, History, LogOut, Map as MapIcon, MessageSquare, Music, Palette, RotateCcw, Search, Send, Settings, Shield, Sparkles, SquareKanban, SquareTerminal, UserPlus, Users, X, ChevronRight } from 'lucide-react';
import type { BoardElement, Character, DiceRoll, JournalNote, Presence, RoomState, User } from '../types';
import type { NotePayload } from '../api';
import type { NoteVisibilityPatch } from './NoteVisibilityModal';
import type { MacroDefinition } from '../macroStorage';
import { getCharacterResources, shortResourceLabel } from '../characterResources';
import { contrastTextColor, DICE_COLORS, GM_DICE_COLOR } from '../diceColors';
import { clampPanelRect, loadPanelLayouts, movePanelRect, resizePanelRect, savePanelLayouts, type PanelId, type PanelLayoutMap, type PanelRect } from '../panelLayout';
import { shortcutForPanel, visiblePanelShortcuts } from '../panelShortcuts';
import { deduplicatePresence, presenceAccountKey } from '../presence';
import RollResult from './RollResult';
import ScenePanel from './ScenePanel';
import JournalPanel from './JournalPanel';
import CardPanel from './CardPanel';
import MusicPanel from './MusicPanel';
import MacroPanel from './MacroPanel';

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
  /** Conservé pour les appellants existants ; le statut textuel n’est plus affiché. */
  connected: boolean;
  unreadRolls: number;
  unreadMessages: number;
  /** Ancienne API à panneau unique, conservée pour les consommateurs existants. */
  activePanel?: RailPanel | null;
  /** Panneaux ouverts simultanément ; sa présence active le mode multi-panneaux. */
  openPanels?: RailPanel[];
  onPanel: (panel: RailPanel | null) => void;
  onRoll: (formula: string) => void;
  onDiceColor: (targetUserId: string | null, color: string) => void;
  onSendMessage: (text: string) => void;
  onOpenCharacter: (id: string) => void;
  onCreateCharacter: () => void;
  /** Fiche ouverte dans son propre panel flottant, sans backdrop modal. */
  characterPanel?: ReactNode;
  characterPanelTitle?: string;
  onInvite: () => void;
  /** MJ : ouvre la gestion des accès à la campagne. */
  onManageMembers?: () => void;
  /** MJ : ouvre la gestion des templates de la campagne. */
  onManageTemplates?: () => void;
  /** MJ : ouvre le sélecteur de thème graphique de la campagne. */
  onManageTheme?: () => void;
  /** MJ : ouvre la gestion des systèmes de dés de la campagne. */
  onManageDiceSystems?: () => void;
  onSaveNote: (note: NotePayload) => void;
  onDeleteNote: (id: string) => void;
  onCreateNote: () => Promise<JournalNote>;
  /** MJ : membres sélectionnables pour les journals privés. */
  journalMembers?: User[];
  /** MJ : change la visibilité d'un journal (public/privé + joueurs autorisés). */
  onSaveNoteVisibility?: (id: string, patch: NoteVisibilityPatch) => Promise<void>;
  /** Carte active du panel Carte (null si aucune). */
  activeCard: BoardElement | null;
  cardNote: JournalNote | undefined;
  onPatchCard: (id: string, data: Record<string, unknown>) => void;
  onDeleteCard: (id: string) => void;
  selectedNoteId?: string | null;
  onSelectNote?: (id: string | null) => void;
  onNotify?: (message: string) => void;
  onJoinScene: (sceneId: string) => void;
  onCreateScene: () => void;
  onEditScene: (sceneId: string) => void;
  onActivateScene: (sceneId: string) => void;
  /** MJ : supprime une scène et son tableau blanc. */
  onDeleteScene: (sceneId: string) => void;
  onSceneSettings: () => void;
  onSearch: () => void;
  onExit: () => void;
  onAdmin?: () => void;
  /** Panel Musique : volume local, lecture diffusée (admin) et bibliothèque. */
  musicVolume: number;
  onMusicVolume: (volume: number) => void;
  audioBlocked: boolean;
  onEnableAudio: () => void;
  onUploadMusic: (files: { file: File; name: string }[]) => Promise<void>;
  onPlayMusic: (trackId: string) => void;
  onStopMusic: () => void;
  onRenameMusic: (trackId: string, name: string) => Promise<void>;
  onDeleteMusic: (trackId: string) => void;
  /** Panel Macro (MJ uniquement) : exécute une macro dans la partie. */
  onRunMacro: (macro: MacroDefinition) => Promise<void>;
}

const dice = [4, 6, 8, 10, 12, 20, 100];
const time = (value: string) => new Date(value).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

const tabIcons: Record<RailPanel, LucideIcon> = {
  chat: MessageSquare,
  dice: Dices,
  characters: Users,
  character: Users,
  journal: BookOpen,
  scenes: MapIcon,
  players: Settings,
  music: Music,
  macro: SquareTerminal,
  card: SquareKanban,
};

function CharacterRow({ character, onOpen }: { character: Character; onOpen: () => void }) {
  const hpPercent = character.maxHp > 0 ? Math.max(0, Math.min(100, (character.hp / character.maxHp) * 100)) : 0;
  // Fiches dynamiques : les ressources du summary remplacent la jauge PV unique.
  const resources = getCharacterResources(character);
  return <button className="character-row" onClick={onOpen}>
    <div className="character-avatar-wrap"><img src={character.avatar} alt="" className="character-avatar" />{character.level > 0 && <span className="character-level">{character.level}</span>}</div>
    <div className="character-row-main"><div className="character-row-title"><strong>{character.name}</strong><ChevronRight size={13} /></div><span className="character-class">{character.class} <i>·</i> {character.player}</span>
      {resources.length > 0 ? <div className="character-resources">{resources.map((resource) => resource.max !== null ? (
        // Ressource bornée : jauge colorée (couleur du template ou auto), une par ligne.
        <div key={resource.id} className="character-resource-line" title={`${resource.label} : ${resource.current} / ${resource.max}`}>
          <div className="hp-track"><span style={{ width: `${Math.max(0, Math.min(100, (resource.current / Math.max(1, resource.max)) * 100))}%`, background: resource.color }} /></div>
          <span>{resource.current}<small> / {resource.max} {shortResourceLabel(resource.label)}</small></span>
        </div>
      ) : (
        // Ressource sans maximum : score texte, valeur teintée de sa couleur.
        <div key={resource.id} className="character-resource-score" title={`${resource.label} : ${resource.current}`}>
          <span><b style={{ color: resource.color }}>{resource.current}</b><small> {shortResourceLabel(resource.label)}</small></span>
        </div>
      ))}</div> : <div className="hp-line"><div className="hp-track"><span style={{ width: `${hpPercent}%`, background: character.color }} /></div><span>{character.maxHp > 0 ? <>{character.hp}<small> / {character.maxHp} PV</small></> : 'Fiche dynamique'}</span></div>}
    </div>
  </button>;
}

function ChatPanel({ room, onSendMessage }: { room: RoomState; onSendMessage: (text: string) => void }) {
  const [message, setMessage] = useState('');
  const submitMessage = (event: FormEvent) => { event.preventDefault(); if (!message.trim()) return; onSendMessage(message.trim()); setMessage(''); };
  return <div className="chat-panel">
    <div className="chat-messages">{room.messages.map((item) => <div className="chat-message" key={item.id}><img src={item.avatar || '/avatars/lyra.svg'} alt="" /><div><div className="chat-message-meta"><strong style={{ color: item.color }}>{item.author}</strong><time>{time(item.createdAt)}</time></div><p>{item.text}</p></div></div>)}</div>
    <form className="chat-composer" onSubmit={submitMessage}><textarea value={message} onChange={(event) => setMessage(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submitMessage(event); } }} placeholder="Écrire un message…" rows={2} /><div><span>Entrée pour envoyer</span><button type="submit" disabled={!message.trim()}><Send size={15} /></button></div></form>
  </div>;
}

function DicePanel({ room, onRoll }: { room: RoomState; onRoll: (formula: string) => void }) {
  const [formula, setFormula] = useState('1d20 + 5');
  const [showHistory, setShowHistory] = useState(false);
  // Par défaut, les 5 derniers jets (tous joueurs confondus) : le dernier en grand,
  // puis les 4 précédents. Le bouton historique en affiche davantage.
  const recentRolls = room.rolls.slice().reverse();
  const lastRoll = recentRolls[0];
  const previousRolls = recentRolls.slice(1, 5);
  const submitRoll = (event?: FormEvent) => { event?.preventDefault(); if (formula.trim()) onRoll(formula.trim()); };
  // Chaque ligne (jets récents comme historique) reprend exactement la
  // présentation du « dernier jet » : carte avec en-tête (auteur, heure) puis
  // résultat en gros à gauche, formule, détail et badges de drapeaux.
  const renderRollRow = (roll: DiceRoll) => <div className="last-roll roll-history-card" key={roll.id}>
    <div className="last-roll-top">
      <span className="roll-history-author">{roll.avatar ? <img src={roll.avatar} alt="" /> : null}{roll.author}</span>
      <span>{time(roll.createdAt)}</span>
    </div>
    <RollResult roll={roll} />
  </div>;
  return <div className="right-panel-scroll">
    <section className="panel-section dice-section">
      <div className="panel-heading"><span><Dices size={14} /> LANCEUR DE DÉS</span><button className={`icon-button tiny ${showHistory ? 'active' : ''}`} title="Historique des jets" onClick={() => setShowHistory(!showHistory)}><History size={15} /></button></div>
      <div className="dice-quick-grid">{dice.map((value) => <button key={value} onClick={() => { setFormula(`1d${value}`); onRoll(`1d${value}`); }} className={value === 20 ? 'd20' : ''}><span className={`die-shape die-${value}`}>{value === 20 ? '⬡' : value === 100 ? '⬢' : '◇'}</span><span>d{value}</span></button>)}</div>
      {(room.diceSystems?.length ?? 0) > 0 && <div className="dice-form-hint">Systèmes : {room.diceSystems.map((system) => <button key={system.id} type="button" onClick={() => { setFormula(system.id); onRoll(system.id); }} title={system.label}>{system.id}</button>)}</div>}
      <form className="dice-form" onSubmit={submitRoll}><input value={formula} onChange={(event) => setFormula(event.target.value)} aria-label="Formule de dés" spellCheck={false} /><button type="submit" className="roll-button"><Dices size={16} />Lancer</button></form>
      <div className="dice-form-hint">Ex. <button type="button" onClick={() => setFormula('2d6 + 3')}>2d6 + 3</button> · <button type="button" onClick={() => setFormula('1d20 + 5')}>1d20 + 5</button> · <button type="button" onClick={() => setFormula('1d10 + 1d8')}>1d10 + 1d8</button> · <button type="button" onClick={() => setFormula('1d6e')} title="Dé explosif : sur un maximum, une relance ajoutée">1d6e</button> · <button type="button" onClick={() => setFormula('1d6E')} title="Explosif à répétition : relance tant que le maximum sort">1d6E</button></div>
      <div className="dice-form-hint">Conservation / comptage : <button type="button" onClick={() => setFormula('3d10g1')} title="Lancer 3d10 et conserver le meilleur dé">3d10g1</button> · <button type="button" onClick={() => setFormula('3d10l2')} title="Lancer 3d10 et conserver les 2 moins bons dés">3d10l2</button> · <button type="button" onClick={() => setFormula('3d10>7')} title="Compter les dés strictement supérieurs à 7">{'3d10>7'}</button> · <button type="button" onClick={() => setFormula('3d10<6')} title="Compter les dés strictement inférieurs à 6">{'3d10<6'}</button></div>
      {lastRoll && !showHistory && <div className="last-roll" key={lastRoll.id}><div className="last-roll-top"><span>DERNIER JET</span><span>{lastRoll.author}</span></div><RollResult roll={lastRoll} trailing={<Sparkles size={17} />} /></div>}
      {!showHistory && previousRolls.length > 0 && <div className="roll-history roll-history-recent">{previousRolls.map(renderRollRow)}</div>}
      {showHistory && <div className="roll-history">{recentRolls.slice(0, 12).map(renderRollRow)}{room.rolls.length === 0 && <p className="empty-copy">Aucun jet pour le moment.</p>}</div>}
    </section>
  </div>;
}

function CharactersPanel({ room, onOpenCharacter, onCreateCharacter }: { room: RoomState; onOpenCharacter: (id: string) => void; onCreateCharacter: () => void }) {
  return <div className="right-panel-scroll">
    <section className="panel-section adventurers-section">
      <div className="panel-heading"><span>LES AVENTURIERS <b>{room.characters.length}</b></span><button className="icon-button tiny" title="Nouveau personnage" aria-label="Nouveau personnage" onClick={onCreateCharacter}><UserPlus size={14} /></button></div>
      <div className="character-list">{room.characters.map((character) => <CharacterRow key={character.id} character={character} onOpen={() => onOpenCharacter(character.id)} />)}</div>
      {room.characters.length === 0 && <p className="empty-copy">Aucun personnage dans cette campagne.</p>}
    </section>
  </div>;
}

function PlayersPanel({ presence, self, user, isGm, onInvite, onManageMembers, onManageTemplates, onManageTheme, onManageDiceSystems, onDiceColor }: { presence: Presence[]; self: Presence | null; user: User; isGm: boolean; onInvite: () => void; onManageMembers?: () => void; onManageTemplates?: () => void; onManageTheme?: () => void; onManageDiceSystems?: () => void; onDiceColor: (targetUserId: string | null, color: string) => void }) {
  const [pickerId, setPickerId] = useState<string | null>(null);
  return <div className="right-panel-scroll">
    <section className="panel-section">
      <div className="panel-heading"><span>JOUEURS CONNECTÉS <b>{presence.length}</b></span></div>
      <div className="players-list">
        {presence.map((player) => {
          const isSelf = Boolean(self && (player.id === self.id || Boolean(player.userId && player.userId === self.userId)));
          // Chacun modifie sa couleur ; le MJ peut modifier celle de n'importe quel joueur de compte.
          const canEdit = isSelf || (isGm && Boolean(player.userId));
          const diceColor = player.diceColor || GM_DICE_COLOR;
          const pickerOpen = pickerId === player.id && canEdit;
          const target = isSelf ? null : player.userId ?? null;
          const pick = (color: string, close = true) => { onDiceColor(target, color); if (close) setPickerId(null); };
          return <div className="player-entry" key={presenceAccountKey(player)}>
            <div className="player-row">
              <img src={player.avatar} alt="" style={{ borderColor: player.color }} />
              <div><strong>{player.name}{isSelf ? ' (vous)' : ''}</strong><span>{player.role}</span></div>
              <button type="button" className="dice-color-swatch" style={{ background: diceColor, color: contrastTextColor(diceColor) }}
                title={canEdit ? `Couleur de dés de ${player.name} — cliquer pour modifier` : `Couleur de dés de ${player.name}`}
                aria-label={`Couleur de dés de ${player.name}`} aria-pressed={pickerOpen} disabled={!canEdit}
                onClick={() => setPickerId(pickerOpen ? null : player.id)}>
                <Dices size={12} />
              </button>
              <i className="status-dot online" />
            </div>
            {pickerOpen && <div className="dice-color-options">
              {DICE_COLORS.map((color) => <button key={color} type="button" title={color} aria-label={`Couleur de dés ${color}`}
                className={'dice-color-option' + (color.toLowerCase() === diceColor.toLowerCase() ? ' active' : '')}
                style={{ background: color }} onClick={() => pick(color)} />)}
              <label className="dice-color-custom" title="Couleur personnalisée">+
                <input type="color" value={diceColor} aria-label="Couleur de dés personnalisée"
                  onChange={(event) => pick(event.target.value, false)} />
              </label>
            </div>}
          </div>;
        })}
        {presence.length === 0 && <p className="empty-copy">Personne d'autre n'est connecté pour le moment.</p>}
      </div>
      <button className="primary-button players-invite" onClick={onInvite}><UserPlus size={15} />Inviter des joueurs</button>
      {isGm && (onManageMembers || onManageTemplates || onManageTheme || onManageDiceSystems) && <div className="players-mj-actions">
        {onManageMembers && <button className="secondary-button compact" onClick={onManageMembers}><Users size={14} />Gérer les accès</button>}
        {onManageTemplates && <button className="secondary-button compact" onClick={onManageTemplates}><FileJson size={14} />Gérer les templates</button>}
        {onManageDiceSystems && <button className="secondary-button compact" onClick={onManageDiceSystems}><Dices size={14} />Systèmes de dés</button>}
        {onManageTheme && <button className="secondary-button compact" onClick={onManageTheme}><Palette size={14} />Thème graphique</button>}
      </div>}
    </section>
  </div>;
}

export default function GameRail({ room, user, presence, self, unreadRolls, unreadMessages, activePanel, openPanels, onPanel, onRoll, onDiceColor, onSendMessage, onOpenCharacter, onCreateCharacter, characterPanel, characterPanelTitle, onInvite, onManageMembers, onManageTemplates, onManageTheme, onManageDiceSystems, onSaveNote, onDeleteNote, onCreateNote, journalMembers, onSaveNoteVisibility, activeCard, cardNote, onPatchCard, onDeleteCard, selectedNoteId, onSelectNote, onNotify, onJoinScene, onCreateScene, onEditScene, onActivateScene, onDeleteScene, onSceneSettings, onSearch, onExit, onAdmin, musicVolume, onMusicVolume, audioBlocked, onEnableAudio, onUploadMusic, onPlayMusic, onStopMusic, onRenameMusic, onDeleteMusic, onRunMacro }: GameRailProps) {
  // Boutons du rail : uniquement les panels à raccourci visibles pour ce rôle
  // (Macro est réservé au MJ). Les panels Carte et Fiche n'ont pas de bouton —
  // ils s'ouvrent depuis une carte du tableau ou un personnage.
  const tabs: { id: RailPanel; label: string; icon: LucideIcon }[] = visiblePanelShortcuts(room.isGm).map(({ panel, label }) => ({
    id: panel,
    label,
    icon: tabIcons[panel],
  }));
  // Panels affichables une fois ouverts (Carte et Fiche compris, sans bouton rail).
  const panelTabs: { id: RailPanel; label: string; icon: LucideIcon }[] = [
    ...tabs,
    { id: 'card', label: 'Carte', icon: tabIcons.card },
    { id: 'character', label: characterPanelTitle || 'Fiche de personnage', icon: tabIcons.character },
  ];
  const visiblePanelIds = (openPanels ?? (activePanel ? [activePanel] : []))
    .filter((id) => id !== 'character' || characterPanel != null);
  const visibleTabs = visiblePanelIds.flatMap((id) => {
    const tab = panelTabs.find((entry) => entry.id === id);
    return tab ? [tab] : [];
  });
  const multiPanel = openPanels !== undefined;
  const visiblePresence = deduplicatePresence(presence, self);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const panelRefs = useRef(new Map<PanelId, HTMLElement>());
  const sessionRef = useRef<DragSession | null>(null);
  const [draggingPanel, setDraggingPanel] = useState<PanelId | null>(null);
  const [frontPanel, setFrontPanel] = useState<PanelId | null>(null);
  const [layouts, setLayouts] = useState<PanelLayoutMap>(() =>
    loadPanelLayouts(typeof localStorage === 'undefined' ? { getItem: () => null } : localStorage, user.id));
  const effectiveFrontPanel = frontPanel && visiblePanelIds.includes(frontPanel)
    ? frontPanel
    : visiblePanelIds[visiblePanelIds.length - 1] || null;
  const previousVisiblePanelIdsRef = useRef<RailPanel[]>([]);

  // Les ouvertures programmatiques (fiche depuis la liste, recherche ou lien)
  // passent au premier plan comme une ouverture depuis le rail.
  useEffect(() => {
    const previous = previousVisiblePanelIdsRef.current;
    const added = visiblePanelIds.filter((id) => !previous.includes(id));
    if (added.length > 0) setFrontPanel(added[added.length - 1]);
    previousVisiblePanelIdsRef.current = visiblePanelIds;
  }, [openPanels, activePanel, characterPanel]);

  useEffect(() => {
    if (typeof localStorage !== 'undefined') savePanelLayouts(localStorage, user.id, layouts);
  }, [layouts, user.id]);

  // Pendant un glissement, ne pas sélectionner le texte de l'interface.
  useEffect(() => {
    if (!draggingPanel) return;
    const previous = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    return () => { document.body.style.userSelect = previous; };
  }, [draggingPanel]);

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
      if (sessionRef.current?.pointerId === event.pointerId) { sessionRef.current = null; setDraggingPanel(null); }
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
    if (!visiblePanelIds.length) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    const box = wrap.getBoundingClientRect();
    setLayouts((current) => {
      let next = current;
      for (const panelId of visiblePanelIds) {
        const rect = current[panelId];
        if (!rect) continue;
        const clamped = clampPanelRect(rect, box.width, box.height);
        if (clamped.x === rect.x && clamped.y === rect.y && clamped.width === rect.width && clamped.height === rect.height) continue;
        if (next === current) next = { ...current };
        next[panelId] = clamped;
      }
      return next;
    });
  }, [openPanels, activePanel]);

  const beginSession = (mode: 'move' | 'resize', panelId: PanelId, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || sessionRef.current) return;
    const panel = panelRefs.current.get(panelId);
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
    setDraggingPanel(panelId);
    setFrontPanel(panelId);
    event.preventDefault();
    // Capture le pointeur : le glissement continue même hors du panneau ou de la fenêtre.
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* pointeur déjà relâché */ }
  };

  const resetLayout = (panelId: PanelId) => setLayouts((current) => {
    const next = { ...current };
    delete next[panelId];
    return next;
  });

  const requestToggle = (panelId: RailPanel) => {
    setFrontPanel(panelId);
    onPanel(multiPanel ? panelId : activePanel === panelId ? null : panelId);
  };
  const requestClose = (panelId: RailPanel) => onPanel(multiPanel ? panelId : null);
  const panelStyle = (panelId: PanelId, index: number): CSSProperties => {
    const rect = layouts[panelId];
    const zIndex = effectiveFrontPanel === panelId ? 55 : 40 + index;
    if (rect) return { left: rect.x, top: rect.y, width: rect.width, height: rect.height, right: 'auto', bottom: 'auto', zIndex };
    return {
      '--panel-offset': `${index * 44}px`,
      '--panel-offset-mobile': `${Math.min(index, 2) * 20}px`,
      zIndex,
    } as CSSProperties;
  };

  return <div className="game-rail-wrap" ref={wrapRef}>
    {visibleTabs.map((tab, index) => {
      const customRect = layouts[tab.id];
      return <section
        key={tab.id}
        ref={(node) => {
          if (node) panelRefs.current.set(tab.id, node);
          else panelRefs.current.delete(tab.id);
        }}
        className={'game-panel' + (draggingPanel === tab.id ? ' dragging' : '') + (customRect ? ' customized' : '') + (effectiveFrontPanel === tab.id ? ' front' : '')}
        style={panelStyle(tab.id, index)}
        aria-label={tab.label}
        data-panel-id={tab.id}
        onPointerDown={() => setFrontPanel(tab.id)}
      >
        <header
          className="game-panel-header"
          title="Glisser pour déplacer le panneau"
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest('button')) return;
            beginSession('move', tab.id, event);
          }}
        >
          <tab.icon size={15} />
          <strong>{tab.label}</strong>
          {tab.id === 'chat' && <span className="tab-badge">{room.messages.length}</span>}
          {customRect && <button className="icon-button tiny" title="Réinitialiser la position et la taille" onClick={() => resetLayout(tab.id)}><RotateCcw size={14} /></button>}
          <button className="icon-button tiny game-panel-close" title="Replier le panneau" onClick={() => requestClose(tab.id)}><X size={15} /></button>
        </header>
        <div className="game-panel-body">
          {tab.id === 'chat' && <ChatPanel room={room} onSendMessage={onSendMessage} />}
          {tab.id === 'dice' && <DicePanel room={room} onRoll={onRoll} />}
          {tab.id === 'characters' && <CharactersPanel room={room} onOpenCharacter={onOpenCharacter} onCreateCharacter={onCreateCharacter} />}
          {tab.id === 'character' && characterPanel}
          {tab.id === 'journal' && <JournalPanel roomId={room.id} notes={room.notes ?? []} userName={user.displayName} userColor={user.diceColor || '#d7b46a'} onCreateNote={onCreateNote} onSave={onSaveNote} onDelete={onDeleteNote} selectedNoteId={selectedNoteId} onSelectNote={onSelectNote} onNotify={onNotify} isGm={room.isGm} members={journalMembers} currentUserId={user.id} onSaveVisibility={onSaveNoteVisibility} />}
          {tab.id === 'card' && <CardPanel key={activeCard?.id ?? 'no-card'} roomId={room.id} card={activeCard} note={cardNote} userName={user.displayName} userColor={user.diceColor || '#d7b46a'} onSaveProjection={onSaveNote} onPatchCard={onPatchCard} onDeleteCard={onDeleteCard} onNotify={onNotify} />}
          {tab.id === 'scenes' && <ScenePanel room={room} user={user} presence={visiblePresence} onJoinScene={onJoinScene} onCreateScene={onCreateScene} onEditScene={onEditScene} onActivateScene={onActivateScene} onDeleteScene={onDeleteScene} onSceneSettings={onSceneSettings} />}
          {tab.id === 'players' && <PlayersPanel presence={visiblePresence} self={self} user={user} isGm={room.isGm} onInvite={onInvite} onManageMembers={onManageMembers} onManageTemplates={onManageTemplates} onManageTheme={onManageTheme} onManageDiceSystems={onManageDiceSystems} onDiceColor={onDiceColor} />}
          {tab.id === 'music' && <MusicPanel room={room} user={user} volume={musicVolume} onVolumeChange={onMusicVolume} audioBlocked={audioBlocked} onEnableAudio={onEnableAudio} onUpload={onUploadMusic} onPlay={onPlayMusic} onStop={onStopMusic} onRename={onRenameMusic} onDelete={onDeleteMusic} onNotify={onNotify} />}
          {tab.id === 'macro' && <MacroPanel userId={user.id} onRun={onRunMacro} onNotify={onNotify} />}
        </div>
        <div
          className="game-panel-resize"
          title="Glisser pour redimensionner"
          onPointerDown={(event) => { event.stopPropagation(); beginSession('resize', tab.id, event); }}
        />
      </section>;
    })}
    <nav className="game-rail" aria-label="Menu de la table">
      {tabs.map((tab) => <button
        key={tab.id}
        className={'game-rail-button ' + (visiblePanelIds.includes(tab.id) ? 'active' : '')}
        title={`${tab.label} (${shortcutForPanel(tab.id)})`}
        aria-label={tab.label}
        aria-keyshortcuts={shortcutForPanel(tab.id)}
        aria-pressed={visiblePanelIds.includes(tab.id)}
        onClick={() => requestToggle(tab.id)}
      >
        <tab.icon size={19} strokeWidth={1.8} />
        {tab.id === 'chat' && unreadMessages > 0 && <span className="game-rail-badge">{unreadMessages > 99 ? '99+' : unreadMessages}</span>}
        {tab.id === 'dice' && unreadRolls > 0 && <span className="game-rail-badge">{unreadRolls > 99 ? '99+' : unreadRolls}</span>}
      </button>)}
      <span className="game-rail-divider" />
      <button className="game-rail-button" title="Rechercher (Ctrl+Espace)" aria-label="Rechercher" onClick={onSearch}><Search size={18} strokeWidth={1.8} /></button>
      {onAdmin && <button className="game-rail-button" title="Administration" aria-label="Administration" onClick={onAdmin}><Shield size={18} strokeWidth={1.8} /></button>}
      <button className="game-rail-button" title="Quitter la campagne" aria-label="Quitter la campagne" onClick={onExit}><LogOut size={18} strokeWidth={1.8} /></button>
    </nav>
  </div>;
}
