import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, BookOpen, Check, ShieldX, X } from 'lucide-react';
import { deleteNoteRequest, getRoom, saveNoteProjectionRequest, socketUrl } from '../api';
import { navigate } from '../router';
import { applyTheme, DEFAULT_THEME } from '../themes';
import type { JournalNote, RoomState, ToastMessage, User } from '../types';
import RavenMark from '../components/RavenMark';

// Crepe/Milkdown est lourd : l'éditeur n'est chargé qu'à l'ouverture du journal.
const JournalEditor = lazy(() => import('../components/JournalEditor'));

const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Opération impossible.';

/** Journal seul, avec sa propre connexion : la table peut rester ouverte ailleurs.
 *  Le contenu est synchronisé par le canal Yjs de l'éditeur ; cette connexion
 *  suit l'état de la campagne (titre, suppression de la note). */
export default function JournalPopoutPage({ roomId, noteId, user }: {
  roomId: string;
  noteId: string;
  user: User;
}) {
  const [room, setRoom] = useState<RoomState | null>(null);
  const roomRef = useRef<RoomState | null>(null);
  roomRef.current = room;
  const [connected, setConnected] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [deleted, setDeleted] = useState(false);
  const hadNoteRef = useRef(false);
  const initialTitleRef = useRef(document.title);
  const note = room?.notes.find((entry) => entry.id === noteId) || null;

  const notify = useCallback((text: string, kind: 'success' | 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current.slice(-3), { id, text, kind }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 3600);
  }, []);

  const receiveRoom = useCallback((next: RoomState) => {
    const previous = roomRef.current;
    if (previous && next.revision < previous.revision) return;
    setRoom((current) => !current || next.revision >= current.revision ? next : current);
    setLoadError('');
  }, []);

  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | undefined;
    let generation = 0;
    let currentSocket: WebSocket | null = null;
    setRoom(null);
    setConnected(false);
    setLoadError('');
    setDeleted(false);
    hadNoteRef.current = false;

    getRoom(roomId).then((state) => {
      if (disposed) return;
      receiveRoom(state);
      hadNoteRef.current = state.notes.some((entry) => entry.id === noteId);
    }).catch((error) => {
      if (!disposed) setLoadError(errorMessage(error));
    });

    const connect = () => {
      if (disposed) return;
      const currentGeneration = ++generation;
      let socket: WebSocket;
      try { socket = new WebSocket(socketUrl(roomId, user.displayName)); }
      catch { reconnectTimer = window.setTimeout(connect, 2000); return; }
      currentSocket = socket;
      socket.onopen = () => {
        if (!disposed && currentGeneration === generation) setConnected(true);
      };
      socket.onmessage = (event) => {
        if (disposed || currentGeneration !== generation) return;
        let payload: any;
        try { payload = JSON.parse(event.data); } catch { return; }
        if (payload.type === 'init' || payload.type === 'state') {
          receiveRoom(payload.state);
          const exists = payload.state.notes.some((entry: JournalNote) => entry.id === noteId);
          if (exists) hadNoteRef.current = true;
          else if (hadNoteRef.current) setDeleted(true);
          setConnected(true);
        } else if (payload.type === 'error') {
          notify(payload.error || 'Erreur de synchronisation', 'error');
        }
      };
      socket.onclose = () => {
        if (disposed || currentGeneration !== generation) return;
        setConnected(false);
        reconnectTimer = window.setTimeout(connect, 1800);
      };
      socket.onerror = () => {
        if (!disposed && currentGeneration === generation) socket.close();
      };
    };
    connect();
    return () => {
      disposed = true;
      generation += 1;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      currentSocket?.close();
      currentSocket = null;
    };
  }, [roomId, noteId, user.displayName, receiveRoom, notify]);

  useEffect(() => {
    document.title = note ? `${note.title} · Journal · Hugginn` : 'Journal · Hugginn';
  }, [note?.title]);
  useEffect(() => () => { document.title = initialTitleRef.current; }, []);
  // La vue détachée suit le thème graphique de la campagne, comme la table.
  const roomTheme = room?.theme;
  const roomThemeCustom = room?.themeCustom;
  const roomThemeCustomKey = JSON.stringify(roomThemeCustom ?? null);
  useEffect(() => {
    if (roomTheme) applyTheme(roomTheme, roomThemeCustom);
  }, [roomTheme, roomThemeCustomKey]);
  useEffect(() => () => applyTheme(DEFAULT_THEME), []);

  const saveProjection = useCallback((payload: { id?: string; title: string; content: string }) => {
    saveNoteProjectionRequest(roomId, payload, user.displayName).catch((error) => {
      notify(errorMessage(error), 'error');
    });
  }, [roomId, user.displayName, notify]);

  const deleteNote = useCallback(() => {
    deleteNoteRequest(roomId, noteId).then(() => {
      window.close();
      window.setTimeout(() => {
        if (!window.closed) navigate(`/campaign/${encodeURIComponent(roomId)}`);
      }, 80);
    }).catch((error) => notify(errorMessage(error), 'error'));
  }, [roomId, noteId, notify]);

  const close = useCallback(() => {
    window.close();
    // Un onglet ouvert manuellement peut refuser window.close() : repli visible.
    window.setTimeout(() => {
      if (!window.closed) navigate(`/campaign/${encodeURIComponent(roomId)}`);
    }, 80);
  }, [roomId]);

  if (loadError) {
    return <div className="character-popout-state">
      <ShieldX size={30} /><h1>Journal indisponible</h1><p>{loadError}</p><div>
        <button className="secondary-button" onClick={() => window.location.reload()}>Réessayer</button>
        <button className="primary-button" onClick={() => navigate(`/campaign/${encodeURIComponent(roomId)}`)}>Retour à la campagne</button>
      </div>
    </div>;
  }

  if (!room) {
    return <div className="character-popout-state"><div className="app-loading"><div className="loading-brand"><RavenMark size={48} /><h1>HUGGINN</h1></div><p>Ouverture du journal…</p><div className="loading-line"><span /></div></div></div>;
  }

  if (deleted || !note) {
    return <div className="character-popout-state"><ShieldX size={30} /><h1>Journal introuvable</h1><p>Cette note n’existe pas ou a été supprimée de la campagne.</p><button className="primary-button" onClick={close}>Fermer</button></div>;
  }

  return <div className="journal-popout-page">
    <header className="character-popout-toolbar">
      <div><span className="eyebrow">HUGGINN · JOURNAL DÉTACHÉ</span><strong>{room.name}</strong></div>
    </header>
    <Suspense fallback={<div className="note-editor"><p className="journal-panel-hint">Ouverture de l'éditeur collaboratif…</p></div>}>
      <JournalEditor
        roomId={roomId}
        noteId={noteId}
        initialTitle={note.title}
        initialContent={note.content}
        userName={user.displayName}
        userColor={user.diceColor || '#d7b46a'}
        onDelete={deleteNote}
        onSaveProjection={saveProjection}
        onNotify={(message) => notify(message, 'error')}
      />
    </Suspense>
    <div className="toast-stack">{toasts.map((toast) => <div key={toast.id} className={'toast toast-' + (toast.kind || 'info')}>
      {toast.kind === 'error' ? <AlertCircle size={17} /> : toast.kind === 'success' ? <Check size={17} /> : <BookOpen size={17} />}
      <span>{toast.text}</span><button aria-label="Fermer la notification" onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}><X size={13} /></button>
    </div>)}</div>
  </div>;
}
