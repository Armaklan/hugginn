import { useState, type FormEvent } from 'react';
import { ChevronRight, Dices, Heart, History, MessageSquare, MoreHorizontal, Plus, Send, Sparkles, Trash2, Users, X } from 'lucide-react';
import type { BoardElement, Character, Presence, RoomState } from '../types';

interface RightPanelProps {
  room: RoomState;
  presence: Presence[];
  connected: boolean;
  tab: 'table' | 'chat';
  onTab: (tab: 'table' | 'chat') => void;
  onRoll: (formula: string) => void;
  onSendMessage: (text: string) => void;
  onOpenCharacter: (id: string) => void;
  selectedElement?: BoardElement;
  onEditElement: (id: string) => void;
  onDeleteElement: (id: string) => void;
  onNotify: (text: string) => void;
}

const dice = [4, 6, 8, 10, 12, 20, 100];
const time = (value: string) => new Date(value).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

function CharacterRow({ character, onOpen }: { character: Character; onOpen: () => void }) {
  const hpPercent = Math.max(0, Math.min(100, (character.hp / character.maxHp) * 100));
  return <button className="character-row" onClick={onOpen}>
    <div className="character-avatar-wrap"><img src={character.avatar} alt="" className="character-avatar" /><span className="character-level">{character.level}</span></div>
    <div className="character-row-main"><div className="character-row-title"><strong>{character.name}</strong><ChevronRight size={13} /></div><span className="character-class">{character.class} <i>·</i> {character.player}</span><div className="hp-line"><div className="hp-track"><span style={{ width: `${hpPercent}%`, background: character.color }} /></div><span>{character.hp}<small> / {character.maxHp} PV</small></span></div></div>
  </button>;
}

export default function RightPanel({ room, presence, connected, tab, onTab, onRoll, onSendMessage, onOpenCharacter, selectedElement, onEditElement, onDeleteElement, onNotify }: RightPanelProps) {
  const [formula, setFormula] = useState('1d20 + 5');
  const [message, setMessage] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const lastRoll = room.rolls[room.rolls.length - 1];
  const submitRoll = (event?: FormEvent) => { event?.preventDefault(); if (formula.trim()) onRoll(formula.trim()); };
  const submitMessage = (event: FormEvent) => { event.preventDefault(); if (!message.trim()) return; onSendMessage(message.trim()); setMessage(''); };

  return <aside className="right-panel">
    <div className="right-panel-tabs"><button className={tab === 'table' ? 'active' : ''} onClick={() => onTab('table')}><Users size={15} />Table</button><button className={tab === 'chat' ? 'active' : ''} onClick={() => onTab('chat')}><MessageSquare size={15} />Chat<span className="tab-badge">{room.messages.length}</span></button><button className="icon-button panel-more" onClick={() => onNotify('Les paramètres de la table sont synchronisés.')}><MoreHorizontal size={18} /></button></div>
    {tab === 'table' ? <div className="right-panel-scroll">
      <section className="panel-section adventurers-section">
        <div className="panel-heading"><span>LES AVENTURIERS <b>{room.characters.length}</b></span><button className="icon-button tiny" title="Ajouter un personnage" onClick={() => onNotify('Invitez un joueur pour ajouter son personnage.')}><Plus size={15} /></button></div>
        <div className="presence-summary"><div className="avatar-stack small">{room.characters.slice(0, 4).map((character) => <img key={character.id} src={character.avatar} alt={character.name} />)}</div><span><i className={`status-dot ${connected ? 'online' : ''}`} />{connected ? `${Math.max(1, presence.length)} connecté${presence.length > 1 ? 's' : ''}` : 'Connexion…'}</span><span className="presence-label">à la table</span></div>
        <div className="character-list">{room.characters.map((character) => <CharacterRow key={character.id} character={character} onOpen={() => onOpenCharacter(character.id)} />)}</div>
      </section>

      {selectedElement && <section className="panel-section selected-element-section">
        <div className="panel-heading"><span>SÉLECTION</span><button className="icon-button tiny" onClick={() => onDeleteElement(selectedElement.id)} title="Supprimer l’élément"><Trash2 size={14} /></button></div>
        <div className="selected-element-card"><button type="button" className="selected-element-open" aria-label="Modifier l’élément sélectionné" title="Modifier l’élément sélectionné" onClick={() => onEditElement(selectedElement.id)}><div className="selected-element-icon">{selectedElement.type === 'token' ? '♙' : selectedElement.type === 'note' ? '▤' : selectedElement.type === 'image' ? '▧' : '◇'}</div><div><strong>{String(selectedElement.data.label || selectedElement.data.text || selectedElement.type)}</strong><span>{selectedElement.type} · {Math.round(selectedElement.width)} × {Math.round(selectedElement.height)} · X {Math.round(selectedElement.x)} Y {Math.round(selectedElement.y)}</span></div><ChevronRight size={15} /></button></div>
      </section>}

      <section className="panel-section dice-section">
        <div className="panel-heading"><span><Dices size={14} /> LANCEUR DE DÉS</span><button className={`icon-button tiny ${showHistory ? 'active' : ''}`} title="Historique des jets" onClick={() => setShowHistory(!showHistory)}><History size={15} /></button></div>
        <div className="dice-quick-grid">{dice.map((value) => <button key={value} onClick={() => { setFormula(`1d${value}`); onRoll(`1d${value}`); }} className={value === 20 ? 'd20' : ''}><span className={`die-shape die-${value}`}>{value === 20 ? '⬡' : value === 100 ? '⬢' : '◇'}</span><span>d{value}</span></button>)}</div>
        <form className="dice-form" onSubmit={submitRoll}><input value={formula} onChange={(event) => setFormula(event.target.value)} aria-label="Formule de dés" spellCheck={false} /><button type="submit" className="roll-button"><Dices size={16} />Lancer</button></form>
        <div className="dice-form-hint">Ex. <button type="button" onClick={() => setFormula('2d6 + 3')}>2d6 + 3</button> · <button type="button" onClick={() => setFormula('1d20 + 5')}>1d20 + 5</button></div>
        {lastRoll && !showHistory && <div className="last-roll" key={lastRoll.id}><div className="last-roll-top"><span>DERNIER JET</span><span>{lastRoll.author}</span></div><div className="last-roll-result"><strong>{lastRoll.total}</strong><div><span>{lastRoll.formula}</span><small>[{lastRoll.results.join(', ')}]{lastRoll.modifier ? ` ${lastRoll.modifier > 0 ? '+' : ''}${lastRoll.modifier}` : ''}</small></div><Sparkles size={17} /></div></div>}
        {showHistory && <div className="roll-history">{room.rolls.slice().reverse().slice(0, 6).map((roll) => <div className="roll-history-row" key={roll.id}><img src={roll.avatar} alt="" /><div><strong>{roll.author}</strong><span>{roll.formula}</span></div><b>{roll.total}</b></div>)}{room.rolls.length === 0 && <p className="empty-copy">Aucun jet pour le moment.</p>}</div>}
      </section>
      <div className="panel-footnote"><span className="status-dot online" />Les jets sont visibles par toute la table</div>
    </div> : <div className="chat-panel">
      <div className="chat-intro"><div className="chat-intro-icon"><MessageSquare size={20} /></div><div><strong>Le bivouac</strong><p>Parlez à votre compagnie, où que vous soyez.</p></div><button className="icon-button tiny" onClick={() => onTab('table')}><X size={15} /></button></div>
      <div className="chat-messages">{room.messages.map((item) => <div className="chat-message" key={item.id}><img src={item.avatar || '/avatars/lyra.svg'} alt="" /><div><div className="chat-message-meta"><strong style={{ color: item.color }}>{item.author}</strong><time>{time(item.createdAt)}</time></div><p>{item.text}</p></div></div>)}{room.rolls.slice(-3).reverse().map((roll) => <div className="chat-roll" key={roll.id}><Dices size={15} /><span><strong>{roll.author}</strong> a lancé <b>{roll.formula}</b></span><strong className="chat-roll-total">{roll.total}</strong></div>)}</div>
      <form className="chat-composer" onSubmit={submitMessage}><textarea value={message} onChange={(event) => setMessage(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submitMessage(event); } }} placeholder="Écrire un message…" rows={2} /><div><span>Entrée pour envoyer</span><button type="submit" disabled={!message.trim()}><Send size={15} /></button></div></form>
    </div>}
  </aside>;
}
