import { useCallback, useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AlertCircle, Bell, Check, ChevronRight, Cloud, Dices, Grid3X3, Hand, Image, Maximize2, Menu, MessageSquare, Minus, MoreHorizontal, MousePointer2, Pencil, Plus, Redo2, Search, Square, StickyNote, Trash2, Type, Undo2, UserPlus, X } from 'lucide-react';
import Sidebar, { type View } from './components/Sidebar';
import Board from './components/Board';
import RightPanel from './components/RightPanel';
import SecondaryView from './components/SecondaryView';
import { CharacterModal, ElementModal, InviteModal, LibraryModal, type LibraryAsset } from './components/Modals';
import { apiRequest, createElement, deleteElementRequest, getRoom, rollRequest, socketUrl, updateElementRequest } from './api';
import { createDemoRoom } from './demo';
import { expandBoardForElement, expandBoardForElements } from './boardGeometry';
import type { BoardElement, Camera, Character, DiceRoll, Presence, RoomState, Tool, ToastMessage } from './types';
import './styles.css';

type ModalType = 'invite' | 'library' | 'character' | 'element' | null;
type Point = { x: number; y: number };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const makeId = () => typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'local-' + Date.now() + '-' + Math.random().toString(16).slice(2);
const roomFromUrl = new URLSearchParams(window.location.search).get('room') || 'aldor';

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Impossible de lire cette image'));
    reader.readAsDataURL(file);
  });
}

function ToolButton({ icon: Icon, label, active, onClick, disabled = false }: { icon: LucideIcon; label: string; active?: boolean; onClick: () => void; disabled?: boolean }) {
  return <button className={'tool-button ' + (active ? 'active' : '')} title={label} aria-label={label} aria-pressed={active} onClick={onClick} disabled={disabled}><Icon size={17} strokeWidth={1.8} /></button>;
}

export default function App() {
  const [room, setRoom] = useState<RoomState | null>(null);
  const roomRef = useRef<RoomState | null>(null);
  roomRef.current = room;
  const [view, setView] = useState<View>('board');
  const [tool, setTool] = useState<Tool>('select');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<'table' | 'chat'>('table');
  const [modal, setModal] = useState<ModalType>(null);
  const [activeCharacterId, setActiveCharacterId] = useState<string | null>(null);
  const [editingElementId, setEditingElementId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<Presence[]>([]);
  const [self, setSelf] = useState<Presence | null>(null);
  const [camera, setCamera] = useState<Camera>({ x: 30, y: 25, scale: 0.65 });
  const [fitSignal, setFitSignal] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const pastRef = useRef<BoardElement[][]>([]);
  const futureRef = useRef<BoardElement[][]>([]);
  const lastRollIdRef = useRef<string | null>(null);
  const cursorLastRef = useRef(0);

  const notify = useCallback((text: string, kind: 'success' | 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current.slice(-3), { id, text, kind }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 3600);
  }, []);

  const send = useCallback((payload: Record<string, unknown>) => {
    const socket = wsRef.current;
    if (socket?.readyState === WebSocket.OPEN) { socket.send(JSON.stringify(payload)); return true; }
    return false;
  }, []);

  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | undefined;
    setRoom(null); setConnected(false); setPresence([]); setSelf(null);
    getRoom(roomFromUrl).then((state) => {
      if (!disposed) setRoom((current) => !current || state.revision >= current.revision ? state : current);
    }).catch(() => { if (!disposed) setRoom((current) => current || createDemoRoom()); });
    const connect = () => {
      if (disposed) return;
      let socket: WebSocket;
      try { socket = new WebSocket(socketUrl(roomFromUrl, 'Armand')); } catch { reconnectTimer = window.setTimeout(connect, 2000); return; }
      wsRef.current = socket;
      socket.onopen = () => { if (!disposed) setConnected(true); };
      socket.onmessage = (event) => {
        if (disposed) return;
        let payload: any;
        try { payload = JSON.parse(event.data); } catch { return; }
        if (payload.type === 'init') {
          setRoom(payload.state); setSelf(payload.self); setPresence(payload.presence || []); setConnected(true);
          lastRollIdRef.current = payload.state.rolls?.[payload.state.rolls.length - 1]?.id || null;
        } else if (payload.type === 'state') {
          const latestRoll = payload.state.rolls?.[payload.state.rolls.length - 1] as DiceRoll | undefined;
          if (latestRoll && latestRoll.id !== lastRollIdRef.current) {
            lastRollIdRef.current = latestRoll.id;
            if (roomRef.current) notify(latestRoll.author + ' a obtenu ' + latestRoll.total + ' · ' + latestRoll.formula, 'success');
          }
          setRoom((current) => !current || payload.state.revision >= current.revision ? payload.state : current);
        } else if (payload.type === 'presence') setPresence(payload.presence || []);
        else if (payload.type === 'cursor') setPresence((current) => current.map((player) => player.id === payload.id ? { ...player, cursor: payload.cursor } : player));
        else if (payload.type === 'error') notify(payload.error || 'Erreur de synchronisation', 'error');
      };
      socket.onclose = () => { if (disposed) return; setConnected(false); wsRef.current = null; reconnectTimer = window.setTimeout(connect, 1800); };
      socket.onerror = () => socket.close();
    };
    connect();
    return () => { disposed = true; if (reconnectTimer) window.clearTimeout(reconnectTimer); wsRef.current?.close(); wsRef.current = null; };
  }, [notify]);

  const remember = useCallback(() => {
    const current = roomRef.current;
    if (!current) return;
    pastRef.current = [...pastRef.current.slice(-29), current.elements];
    futureRef.current = [];
  }, []);

  const addElement = useCallback((element: BoardElement) => {
    remember();
    setRoom((current) => current ? {
      ...current,
      elements: [...current.elements.filter((item) => item.id !== element.id), element],
      board: expandBoardForElement(current.board, element),
    } : current);
    if (!send({ type: 'element:add', element })) createElement(roomFromUrl, element).catch((error) => notify(error.message, 'error'));
  }, [remember, send, notify]);

  const updateElement = useCallback((id: string, patch: Partial<BoardElement>, sync = true) => {
    if (sync && patch.data) remember();
    setRoom((current) => {
      if (!current) return current;
      let changed: BoardElement | undefined;
      const elements = current.elements.map((item) => {
        if (item.id !== id) return item;
        changed = { ...item, ...patch, id: item.id, data: { ...item.data, ...(patch.data || {}) } };
        return changed;
      });
      return { ...current, elements, board: changed ? expandBoardForElement(current.board, changed) : current.board };
    });
    if (sync && !send({ type: 'element:update', id, patch })) updateElementRequest(roomFromUrl, id, patch).catch((error) => notify(error.message, 'error'));
  }, [remember, send, notify]);

  // Les éditions discrètes attendent une confirmation HTTP ; les glissements restent en WebSocket.
  const saveElementDetails = useCallback(async (id: string, patch: Partial<BoardElement>) => {
    try {
      const updated = await updateElementRequest(roomFromUrl, id, patch);
      setRoom((current) => {
        if (!current) return current;
        let changed: BoardElement | undefined;
        const elements = current.elements.map((item) => {
          if (item.id !== id) return item;
          changed = { ...item, ...updated, id: item.id, data: { ...item.data, ...updated.data } };
          return changed;
        });
        return { ...current, elements, board: changed ? expandBoardForElement(current.board, changed) : current.board };
      });
      notify('Modifications enregistrées et partagées.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Enregistrement impossible.', 'error');
      throw error;
    }
  }, [notify]);

  const deleteElement = useCallback((id: string) => {
    remember(); setSelectedId(null);
    setRoom((current) => current ? { ...current, elements: current.elements.filter((item) => item.id !== id) } : current);
    if (!send({ type: 'element:delete', id })) deleteElementRequest(roomFromUrl, id).catch((error) => notify(error.message, 'error'));
  }, [remember, send, notify]);

  const commitElements = useCallback((elements: BoardElement[], record = true) => {
    if (record) remember();
    setRoom((current) => current ? { ...current, elements, board: expandBoardForElements(current.board, elements) } : current);
    if (!send({ type: 'elements:replace', elements })) apiRequest('/api/rooms/' + roomFromUrl + '/elements', { method: 'PUT', body: JSON.stringify({ elements }) }).catch((error) => notify(error.message, 'error'));
  }, [remember, send, notify]);

  const undo = useCallback(() => {
    const previous = pastRef.current.pop();
    if (!previous || !roomRef.current) { notify('Aucune action à annuler.'); return; }
    futureRef.current.push(roomRef.current.elements); commitElements(previous, false); notify('Dernière action annulée.');
  }, [commitElements, notify]);
  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next || !roomRef.current) { notify('Aucune action à rétablir.'); return; }
    pastRef.current.push(roomRef.current.elements); commitElements(next, false); notify('Action rétablie.');
  }, [commitElements, notify]);

  const updateBoard = useCallback((patch: Partial<RoomState['board']>) => {
    setRoom((current) => current ? { ...current, board: { ...current.board, ...patch } } : current);
    if (!send({ type: 'board:update', patch })) apiRequest('/api/rooms/' + roomFromUrl + '/board', { method: 'PUT', body: JSON.stringify(patch) }).catch((error) => notify(error.message, 'error'));
  }, [send, notify]);

  const addAsset = useCallback((asset: LibraryAsset, point?: Point) => {
    const isToken = asset.kind === 'token';
    const center = point || { x: 735 + Math.random() * 100, y: 420 + Math.random() * 100 };
    const size = isToken ? 82 : 180;
    addElement({ id: makeId(), type: isToken ? 'token' : 'image', x: center.x - size / 2, y: center.y - size / 2, width: size, height: size, rotation: 0, z: (roomRef.current?.elements.length || 0) + 1, data: { image: asset.src, label: asset.label || asset.name, color: asset.color || '#d7b46a', ring: asset.color || '#d7b46a', status: 'active' } });
    setModal(null); notify(asset.name + ' ajouté à la table.', 'success');
  }, [addElement, notify]);

  const handleFiles = useCallback(async (files: File[], point: Point = { x: 760, y: 470 }) => {
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (!images.length) { notify('Choisissez un fichier image (PNG, JPG, SVG…).', 'error'); return; }
    let added = 0;
    for (const [index, file] of images.entries()) {
      if (file.size > 10 * 1024 * 1024) { notify(file.name + ' dépasse la limite de 10 Mo.', 'error'); continue; }
      try {
        const src = await fileToDataUrl(file);
        addElement({ id: makeId(), type: 'image', x: point.x - 90 + index * 22, y: point.y - 90 + index * 22, width: 180, height: 180, rotation: 0, z: (roomRef.current?.elements.length || 0) + 1, data: { image: src, label: file.name.replace(/\.[^.]+$/, ''), color: '#d7b46a' } });
        added += 1;
      } catch { notify('Impossible d’importer ' + file.name + '.', 'error'); }
    }
    setModal(null);
    if (added) notify(added + ' image' + (added > 1 ? 's' : '') + ' ajoutée' + (added > 1 ? 's' : '') + ' et partagée' + (added > 1 ? 's' : '') + '.', 'success');
  }, [addElement, notify]);

  const roll = useCallback((formula: string) => {
    if (!send({ type: 'roll', formula })) {
      rollRequest(roomFromUrl, formula, self?.name || 'Armand').then((result) => {
        const diceRoll = result as DiceRoll;
        lastRollIdRef.current = diceRoll.id;
        setRoom((current) => current ? { ...current, rolls: [...current.rolls, diceRoll] } : current);
        notify(diceRoll.author + ' a obtenu ' + diceRoll.total + ' · ' + diceRoll.formula, 'success');
      }).catch((error) => notify(error.message, 'error'));
    }
  }, [send, self, notify]);

  const sendChat = useCallback((text: string) => {
    const optimistic = { id: makeId(), author: self?.name || 'Armand', avatar: self?.avatar || '/avatars/lyra.svg', color: self?.color || '#d7b46a', text, createdAt: new Date().toISOString() };
    setRoom((current) => current ? { ...current, messages: [...current.messages, optimistic] } : current);
    if (!send({ type: 'message:add', text })) apiRequest('/api/rooms/' + roomFromUrl + '/messages', { method: 'POST', body: JSON.stringify({ text, author: optimistic.author, avatar: optimistic.avatar, color: optimistic.color }) }).catch((error) => notify(error.message, 'error'));
  }, [self, send, notify]);

  const saveCharacter = useCallback((id: string, patch: Partial<Character>) => {
    setRoom((current) => current ? { ...current, characters: current.characters.map((character) => character.id === id ? { ...character, ...patch, stats: { ...character.stats, ...(patch.stats || {}) } } : character) } : current);
    if (!send({ type: 'character:update', id, patch })) apiRequest('/api/rooms/' + roomFromUrl + '/characters/' + id, { method: 'PATCH', body: JSON.stringify(patch) }).catch((error) => notify(error.message, 'error'));
  }, [send, notify]);

  const handleCursor = useCallback((point: Point | null) => {
    const now = Date.now();
    if (point && now - cursorLastRef.current < 45) return;
    cursorLastRef.current = now; send({ type: 'cursor', cursor: point });
  }, [send]);

  const openCharacter = useCallback((id: string) => { setActiveCharacterId(id); setModal('character'); }, []);
  const openElement = useCallback((id: string) => { setSelectedId(id); setEditingElementId(id); setModal('element'); }, []);
  const closeElementEditor = useCallback(() => { setModal(null); setEditingElementId(null); }, []);
  const changeView = useCallback((next: View) => { setView(next); setSidebarOpen(false); setSelectedId(null); }, []);
  const zoomBy = (factor: number) => setCamera((current) => ({ ...current, scale: clamp(current.scale * factor, 0.05, 4) }));

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (['INPUT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); return; }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) { event.preventDefault(); deleteElement(selectedId); return; }
      if (event.key === 'Escape') { if (!modal) { setSelectedId(null); setEditingElementId(null); } return; }
      const shortcuts: Record<string, Tool> = { v: 'select', h: 'pan', d: 'draw', n: 'note', t: 'text', r: 'shape', i: 'image' };
      const nextTool = shortcuts[event.key.toLowerCase()];
      if (nextTool) { setTool(nextTool); if (nextTool === 'image') setModal('library'); }
    };
    window.addEventListener('keydown', handler); return () => window.removeEventListener('keydown', handler);
  }, [selectedId, deleteElement, undo, redo, modal]);

  if (!room) return <div className="app-loading"><div className="loading-brand"><span>◆</span><h1>HUGGINN</h1></div><p>Ouverture de votre table…</p><div className="loading-line"><span /></div></div>;

  const selectedElement = room.elements.find((element) => element.id === selectedId);
  const editingElement = room.elements.find((element) => element.id === editingElementId);
  const activeCharacter = room.characters.find((character) => character.id === activeCharacterId);
  const headerAvatars = presence.length ? presence.map((player) => ({ id: player.id, avatar: player.avatar, name: player.name, color: player.color })) : room.characters.map((character) => ({ id: character.id, avatar: character.avatar, name: character.name, color: character.color }));
  const normalizedSearch = searchQuery.toLowerCase().trim();
  const searchResults = normalizedSearch ? [
    ...room.characters.filter((character) => (character.name + ' ' + character.class).toLowerCase().includes(normalizedSearch)).map((character) => ({ id: character.id, kind: 'character' as const, title: character.name, subtitle: character.class, avatar: character.avatar })),
    ...room.elements.filter((element) => (String(element.data.label || '') + ' ' + String(element.data.text || '') + ' ' + element.type).toLowerCase().includes(normalizedSearch)).map((element) => ({ id: element.id, kind: 'element' as const, title: String(element.data.label || element.data.text || element.type), subtitle: element.type, avatar: String(element.data.image || '/assets/chest.svg') })),
  ].slice(0, 6) : [];

  return <div className={'app-shell ' + (sidebarOpen ? 'sidebar-open' : '')}>
    <Sidebar room={room} view={view} onView={changeView} presence={presence} onInvite={() => setModal('invite')} onNotify={notify} />
    {sidebarOpen && <button className="sidebar-scrim" onClick={() => setSidebarOpen(false)} aria-label="Fermer le menu" />}
    <main className="main-shell">
      <header className="topbar">
        <div className="topbar-left"><button className="mobile-menu icon-button" onClick={() => setSidebarOpen(!sidebarOpen)}><Menu size={19} /></button><div className="breadcrumb"><span>Campagnes</span><ChevronRight size={13} /><strong>{room.name}</strong></div></div>
        <div className="topbar-right"><div className="header-search"><Search size={15} /><input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Rechercher…" aria-label="Rechercher dans la campagne" />{searchQuery && <button onClick={() => setSearchQuery('')}><X size={13} /></button>}{normalizedSearch && <div className="search-results">{searchResults.length ? searchResults.map((result) => <button key={result.kind + '-' + result.id} onClick={() => { if (result.kind === 'character') openCharacter(result.id); else { setView('board'); setSelectedId(result.id); } setSearchQuery(''); }}><img src={result.avatar} alt="" /><span><strong>{result.title}</strong><small>{result.subtitle}</small></span><ChevronRight size={13} /></button>) : <p>Aucun résultat</p>}</div>}</div><span className={'live-status ' + (connected ? 'online' : 'offline')}><i />{connected ? 'En direct' : 'Hors ligne'}</span><button className="icon-button notification-button" title="Notifications" onClick={() => notify('Vous êtes à jour. Bonne partie!')}><Bell size={18} /><span>2</span></button><div className="avatar-stack header-avatars">{headerAvatars.slice(0, 4).map((player) => <img key={player.id} src={player.avatar} alt={player.name} title={player.name} style={{ borderColor: player.color }} />)}{headerAvatars.length > 4 && <span>+{headerAvatars.length - 4}</span>}</div><button className="primary-button invite-button" onClick={() => setModal('invite')}><UserPlus size={15} /><span>Inviter</span></button></div>
      </header>

      {view === 'board' ? <>
        <div className="board-heading"><div><div className="board-eyebrow"><span>TABLE DE JEU</span><ChevronRight size={12} /><span>{room.chapter}</span></div><h1>{room.scene}<span className="scene-live"><i />EN COURS</span></h1><p>Bienvenue à votre table, Armand. Que l’histoire commence.</p></div><div className="board-heading-actions"><span className="save-state"><Cloud size={14} /><span>{connected ? 'Tout est synchronisé' : 'Sauvegarde locale'}</span></span><button className="secondary-button compact" onClick={() => setRightTab(rightTab === 'chat' ? 'table' : 'chat')}><MessageSquare size={15} /><span>Ouvrir le chat</span></button><button className="icon-button" onClick={() => notify('Options de la scène : grille, arrière-plan et permissions.')}><MoreHorizontal size={19} /></button></div></div>
        <div className="workspace">
          <section className="board-column">
            <div className="board-toolbar"><div className="tool-group"><ToolButton icon={MousePointer2} label="Sélection (V)" active={tool === 'select'} onClick={() => setTool('select')} /><ToolButton icon={Hand} label="Déplacer la vue (H)" active={tool === 'pan'} onClick={() => setTool('pan')} /><span className="toolbar-divider" /><ToolButton icon={Pencil} label="Dessiner (D)" active={tool === 'draw'} onClick={() => setTool('draw')} /><ToolButton icon={Square} label="Forme (R)" active={tool === 'shape'} onClick={() => setTool('shape')} /><ToolButton icon={StickyNote} label="Note (N)" active={tool === 'note'} onClick={() => setTool('note')} /><ToolButton icon={Type} label="Texte (T)" active={tool === 'text'} onClick={() => setTool('text')} /><ToolButton icon={Image} label="Image / bibliothèque (I)" active={tool === 'image'} onClick={() => { setTool('image'); setModal('library'); }} /><span className="toolbar-divider" /><ToolButton icon={Trash2} label="Supprimer la sélection (Suppr)" disabled={!selectedId} onClick={() => selectedId && deleteElement(selectedId)} /></div><div className="tool-group toolbar-right"><ToolButton icon={Undo2} label="Annuler (Ctrl+Z)" onClick={undo} /><ToolButton icon={Redo2} label="Rétablir (Ctrl+Maj+Z)" onClick={redo} /><span className="toolbar-divider" /><ToolButton icon={Grid3X3} label="Afficher ou masquer la grille" active={room.board.gridVisible} onClick={() => updateBoard({ gridVisible: !room.board.gridVisible })} /><ToolButton icon={Maximize2} label="Ajuster la carte à l’écran" onClick={() => setFitSignal((value) => value + 1)} /></div></div>
            <Board room={room} tool={tool} onToolChange={setTool} selectedId={selectedId} onSelect={setSelectedId} camera={camera} onCameraChange={setCamera} fitSignal={fitSignal} presence={presence} self={self} onAddElement={addElement} onUpdateElement={updateElement} onEditElement={openElement} onOpenLibrary={() => setModal('library')} onDropFiles={handleFiles} onDropAsset={(asset, point) => addAsset({ id: makeId(), name: asset.label || 'Élément importé', src: asset.src, kind: asset.kind === 'token' || asset.type === 'token' ? 'token' : 'image', label: asset.label, color: asset.color }, point)} onCursor={handleCursor} onNotify={notify} />
            <div className="board-statusbar"><div><span className={'status-dot ' + (connected ? 'online' : '')} /><span>{connected ? 'Synchronisé en temps réel' : 'Mode hors ligne'}</span><i /><span>{room.elements.length} éléments</span><i /><span>Grille {room.board.gridSize} px</span></div><div className="zoom-controls"><button onClick={() => zoomBy(0.85)} title="Zoom arrière"><Minus size={14} /></button><button className="zoom-value" onClick={() => setFitSignal((value) => value + 1)}>{Math.round(camera.scale * 100)}%</button><button onClick={() => zoomBy(1.18)} title="Zoom avant"><Plus size={14} /></button><span className="toolbar-divider" /><button onClick={() => setFitSignal((value) => value + 1)} title="Ajuster"><Maximize2 size={14} /></button></div></div>
          </section>
          <RightPanel room={room} presence={presence} connected={connected} tab={rightTab} onTab={setRightTab} onRoll={roll} onSendMessage={sendChat} onOpenCharacter={openCharacter} selectedElement={selectedElement} onEditElement={openElement} onDeleteElement={deleteElement} onNotify={notify} />
        </div>
      </> : <SecondaryView view={view} room={room} onBack={() => setView('board')} onOpenCharacter={openCharacter} onAddAsset={(asset) => { addAsset(asset); setView('board'); }} onUploadFiles={(files) => { handleFiles(files); setView('board'); }} onNotify={notify} />}
    </main>

    {modal === 'invite' && <InviteModal room={room} onClose={() => setModal(null)} onNotify={notify} />}
    {modal === 'library' && <LibraryModal onClose={() => setModal(null)} onAddAsset={(asset) => addAsset(asset)} onUploadFiles={(files) => handleFiles(files)} onNotify={notify} />}
    {modal === 'character' && activeCharacter && <CharacterModal character={activeCharacter} onClose={() => setModal(null)} onSave={(patch) => saveCharacter(activeCharacter.id, patch)} onRoll={roll} />}
    {modal === 'element' && editingElement && <ElementModal key={editingElement.id} element={editingElement} onClose={closeElementEditor} onSave={(patch) => saveElementDetails(editingElement.id, patch)} />}
    <div className="toast-stack">{toasts.map((toast) => <div key={toast.id} className={'toast toast-' + (toast.kind || 'info')}>{toast.kind === 'error' ? <AlertCircle size={17} /> : toast.kind === 'success' ? <Check size={17} /> : <Dices size={17} />}<span>{toast.text}</span><button onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}><X size={13} /></button></div>)}</div>
  </div>;
}
