import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Dices, ShieldX, X } from 'lucide-react';
import {
  assignCharacterOwnerRequest, deleteCharacterRequest, getCampaignMembers, getRoom, rollRequest,
  socketUrl, updateCharacterRequest,
} from '../api';
import { navigate } from '../router';
import { applyTheme, DEFAULT_THEME } from '../themes';
import type { Character, DiceRoll, Presence, RoomState, ToastMessage, User } from '../types';
import { CharacterModal } from '../components/Modals';
import DiceThrowLayer from '../components/DiceThrowLayer';
import RavenMark from '../components/RavenMark';

const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Opération impossible.';

/** Fiche seule, avec sa propre connexion : la table peut rester ouverte ailleurs. */
export default function CharacterPopoutPage({ roomId, characterId, user }: {
  roomId: string;
  characterId: string;
  user: User;
}) {
  const [room, setRoom] = useState<RoomState | null>(null);
  const roomRef = useRef<RoomState | null>(null);
  roomRef.current = room;
  const isGm = room?.isGm ?? false;
  const [self, setSelf] = useState<Presence | null>(null);
  const selfIdRef = useRef<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [campaignMembers, setCampaignMembers] = useState<User[]>([]);
  const [campaignMembersLoading, setCampaignMembersLoading] = useState(false);
  const [throwQueue, setThrowQueue] = useState<DiceRoll[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const initialTitleRef = useRef(document.title);
  const character = room?.characters.find((entry) => entry.id === characterId) || null;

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
    setRoom(null);
    setConnected(false);
    setLoadError('');

    getRoom(roomId).then((state) => {
      if (!disposed) receiveRoom(state);
    }).catch((error) => {
      if (!disposed) setLoadError(errorMessage(error));
    });

    const connect = () => {
      if (disposed) return;
      const currentGeneration = ++generation;
      let socket: WebSocket;
      try { socket = new WebSocket(socketUrl(roomId, user.displayName)); }
      catch { reconnectTimer = window.setTimeout(connect, 2000); return; }
      wsRef.current = socket;
      socket.onopen = () => {
        if (!disposed && currentGeneration === generation) setConnected(true);
      };
      socket.onmessage = (event) => {
        if (disposed || currentGeneration !== generation) return;
        let payload: any;
        try { payload = JSON.parse(event.data); } catch { return; }
        if (payload.type === 'init') {
          selfIdRef.current = payload.self?.id || null;
          setSelf(payload.self || null);
          receiveRoom(payload.state);
          setConnected(true);
        } else if (payload.type === 'state') {
          // Les changements de scène ne ferment pas une fiche détachée.
          receiveRoom(payload.state);
        } else if (payload.type === 'presence') {
          const me = (payload.presence || []).find((player: Presence) => player.id === selfIdRef.current);
          if (me) setSelf(me);
        } else if (payload.type === 'error') {
          notify(payload.error || 'Erreur de synchronisation', 'error');
        }
      };
      socket.onclose = () => {
        if (disposed || currentGeneration !== generation) return;
        setConnected(false);
        if (wsRef.current === socket) wsRef.current = null;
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
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [roomId, user.displayName, receiveRoom, notify]);

  useEffect(() => {
    let disposed = false;
    if (!isGm) { setCampaignMembers([]); return; }
    setCampaignMembersLoading(true);
    getCampaignMembers(roomId).then((members) => {
      if (!disposed) setCampaignMembers(members);
    }).catch((error) => {
      if (!disposed) notify(errorMessage(error), 'error');
    }).finally(() => {
      if (!disposed) setCampaignMembersLoading(false);
    });
    return () => { disposed = true; };
  }, [roomId, isGm, notify]);

  useEffect(() => {
    document.title = character ? `${character.name} · Hugginn` : 'Fiche de personnage · Hugginn';
  }, [character?.name]);
  useEffect(() => () => { document.title = initialTitleRef.current; }, []);
  // La vue détachée suit le thème graphique de la campagne, comme la table.
  const roomTheme = room?.theme;
  const roomThemeCustom = room?.themeCustom;
  const roomThemeCustomKey = JSON.stringify(roomThemeCustom ?? null);
  useEffect(() => {
    if (roomTheme) applyTheme(roomTheme, roomThemeCustom);
  }, [roomTheme, roomThemeCustomKey]);
  useEffect(() => () => applyTheme(DEFAULT_THEME), []);

  const saveCharacter = useCallback(async (id: string, patch: Partial<Character>) => {
    const previous = roomRef.current?.characters.find((entry) => entry.id === id);
    const revision = roomRef.current?.revision;
    setRoom((current) => current ? {
      ...current,
      characters: current.characters.map((entry) => entry.id === id ? {
        ...entry, ...patch, id: entry.id,
        stats: { ...entry.stats, ...(patch.stats || {}) },
        values: patch.values ? { ...entry.values, ...patch.values } : entry.values,
      } : entry),
    } : current);
    try {
      const updated = await updateCharacterRequest(roomId, id, patch);
      setRoom((current) => {
        // Ne jamais écraser une diffusion plus récente avec une réponse HTTP tardive.
        if (!current || current.revision !== revision) return current;
        return { ...current, characters: current.characters.map((entry) => entry.id === id ? updated : entry) };
      });
    } catch (error) {
      setRoom((current) => {
        if (!current || !previous || current.revision !== revision) return current;
        return { ...current, characters: current.characters.map((entry) => entry.id === id ? previous : entry) };
      });
      notify(errorMessage(error), 'error');
      throw error;
    }
  }, [roomId, notify]);

  const assignOwner = useCallback(async (id: string, ownerId: string | null) => {
    try {
      const updated = await assignCharacterOwnerRequest(roomId, id, ownerId);
      setRoom((current) => current ? {
        ...current,
        characters: current.characters.map((entry) => entry.id === id ? updated : entry),
      } : current);
      notify(ownerId ? 'Personnage associé au joueur.' : 'Personnage dissocié.', 'success');
    } catch (error) {
      notify(errorMessage(error), 'error');
      throw error;
    }
  }, [roomId, notify]);

  const roll = useCallback((formula: string) => {
    // La réponse HTTP confirme le jet et alimente l'animation uniquement ici :
    // les jets des autres fenêtres ne surgissent pas sur l'écran détaché.
    rollRequest(roomId, formula, self?.name || user.displayName, self?.diceColor || user.diceColor)
      .then((result) => {
        const diceRoll = result as DiceRoll;
        setThrowQueue((current) => [...current.slice(-4), diceRoll]);
        setRoom((current) => current ? {
          ...current,
          rolls: [...current.rolls.filter((entry) => entry.id !== diceRoll.id), diceRoll],
        } : current);
        notify(`${diceRoll.author} a obtenu ${diceRoll.total} · ${diceRoll.formula}`, 'success');
      })
      .catch((error) => notify(errorMessage(error), 'error'));
  }, [roomId, self, user.displayName, user.diceColor, notify]);

  const close = useCallback(() => {
    window.close();
    // Un onglet ouvert manuellement peut refuser window.close() : repli visible.
    window.setTimeout(() => {
      if (!window.closed) navigate(`/campaign/${encodeURIComponent(roomId)}`);
    }, 80);
  }, [roomId]);

  if (!room) {
    return <div className="character-popout-state">
      {loadError ? <><ShieldX size={30} /><h1>Fiche indisponible</h1><p>{loadError}</p><div>
        <button className="secondary-button" onClick={() => window.location.reload()}>Réessayer</button>
        <button className="primary-button" onClick={() => navigate(`/campaign/${encodeURIComponent(roomId)}`)}>Retour à la campagne</button>
      </div></> : <div className="app-loading"><div className="loading-brand"><RavenMark size={48} /><h1>HUGGINN</h1></div><p>Ouverture de la fiche…</p><div className="loading-line"><span /></div></div>}
    </div>;
  }

  if (!character) {
    return <div className="character-popout-state"><ShieldX size={30} /><h1>Personnage introuvable</h1><p>Cette fiche n’existe pas ou n’est plus disponible dans la campagne.</p><button className="primary-button" onClick={() => navigate(`/campaign/${encodeURIComponent(roomId)}`)}>Retour à la campagne</button></div>;
  }

  return <div className="character-popout-page">
    <header className="character-popout-toolbar">
      <div><span className="eyebrow">HUGGINN · FICHE DÉTACHÉE</span><strong>{room.name}</strong></div>
    </header>
    <CharacterModal
      character={character}
      canEdit={isGm || character.canEdit === true || Boolean(character.ownerId && character.ownerId === user.id)}
      canAssign={isGm}
      canDelete={isGm}
      onDelete={() => {
        if (!window.confirm(`Supprimer définitivement le personnage « ${character.name} » ?`)) return;
        // La diffusion qui suit affiche l'écran « Personnage introuvable » de
        // cette vue détachée, comme pour une suppression faite ailleurs.
        deleteCharacterRequest(roomId, character.id)
          .catch((error) => notify(errorMessage(error), 'error'));
      }}
      assignableUsers={campaignMembers}
      assignableUsersLoading={campaignMembersLoading}
      onAssignOwner={(ownerId) => assignOwner(character.id, ownerId)}
      onClose={close}
      onSave={(patch) => saveCharacter(character.id, patch)}
      onRoll={roll}
    />
    <DiceThrowLayer queue={throwQueue} activeModal="character" onDone={() => setThrowQueue((current) => current.slice(1))} />
    <div className="toast-stack">{toasts.map((toast) => <div key={toast.id} className={'toast toast-' + (toast.kind || 'info')}>
      {toast.kind === 'error' ? <AlertCircle size={17} /> : toast.kind === 'success' ? <Check size={17} /> : <Dices size={17} />}
      <span>{toast.text}</span><button aria-label="Fermer la notification" onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}><X size={13} /></button>
    </div>)}</div>
  </div>;
}
