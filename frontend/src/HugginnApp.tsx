import { useCallback, useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AlertCircle, Check, Dices, Gauge, Grid3X3, Hand, Image, Maximize2, Minus, MousePointer2, Pencil, Plus, Redo2, Spline, Square, SquareKanban, StickyNote, Trash2, Type, Undo2, Volume2, X } from 'lucide-react';
import Board from './components/Board';
import DiceThrowLayer from './components/DiceThrowLayer';
import GameRail, { type RailPanel } from './components/GameRail';
import QuickChatBar from './components/QuickChatBar';
import SearchPalette from './components/SearchPalette';
import LinkModal from './components/LinkModal';
import { buildSearchResults, parseSearchCommand, type SearchCommand, type SearchResult } from './search';
import { isPanelAllowed, panelForShortcut } from './panelShortcuts';
import MacroPromptModal from './components/MacroPromptModal';
import { createMacroApi, executeMacro, MacroCancelledError, type MacroPromptRequest } from './macroRuntime';
import type { MacroDefinition } from './macroStorage';
import { CharacterModal, ElementModal, InviteModal } from './components/Modals';
import CharacterCreateModal from './components/CharacterCreateModal';
import CampaignMembersModal from './components/CampaignMembersModal';
import CampaignTemplatesModal from './components/CampaignTemplatesModal';
import DiceSystemsModal from './components/DiceSystemsModal';
import ThemeModal from './components/ThemeModal';
import SceneModal from './components/SceneModal';
import { activateSceneRequest, apiRequest, assignCharacterFolderRequest, assignCharacterOwnerRequest, assignJournalNoteFolderRequest, assignMusicTrackFolderRequest, createCharacterFolderRequest, createCharacterRequest, createElement, createJournalFolderRequest, createMusicFolderRequest, createSceneRequest, deleteCharacterFolderRequest, deleteCharacterRequest, deleteElementRequest, deleteJournalFolderRequest, deleteMusicFolderRequest, deleteMusicTrackRequest, deleteNoteRequest, deleteSceneRequest, fetchMusicAudioUrl, fileToDataUrl, getAvailableTemplates, getAvailableUsers, getCampaignMembers, getCharacterTemplates, getRoom, importJournalRequest, patchElementsRequest, renameCharacterFolderRequest, renameJournalFolderRequest, renameMusicFolderRequest, renameMusicTrackRequest, replaceElementsRequest, rollRequest, saveNoteRequest, setMusicPlaybackRequest, setRoomDiceSystems, setRoomMembers, setRoomTemplates, setThemeRequest, socketUrl, updateBoardRequest, updateCharacterRequest, updateDiceColorRequest, updateElementRequest, updateNoteVisibilityRequest, updateSceneRequest, uploadImageRequest, uploadMusicTrackRequest, type NotePayload } from './api';
import type { ScenePayload } from './api';
import { isValidDiceColor } from './diceColors';
import { clampVolume, loadMusicVolume, saveMusicVolume } from './musicUtils';
import { loadBoardColors, saveBoardColors, type BoardColors } from './boardColors';
import { getBoardToolShortcut } from './boardShortcuts';
import { createDemoRoom } from './demo';
import { resolveInit } from './sceneSync';
import { expandBoardForElement, expandBoardForElements } from './boardGeometry';
import { applyElementPatches, applyPendingPatches, confirmPendingPatches, dropPendingSeq, recordPendingPatches, type PendingPatches } from './roomPatches';
import { reorderElements, type ZOrderMode } from './elementOrders';
import { expandIdsToGroups, groupPatches, selectionHasGroup, ungroupPatches } from './elementGroups';
import { createLinkElement, planCascadeDelete } from './elementLinks';
import { buildClipboard, planPaste, type ClipboardContent } from './elementClipboard';
import { SHAPE_PRESETS } from './shapes';
import type { LinkTarget } from './linkTarget';
import type { BoardCenterRequest, BoardElement, Camera, Character, CharacterTemplate, ChatMessage, DiceRoll, ElementPatch, Folder, JournalNote, Presence, RoomState, SnackbarMessage, ThemeId, Tool, ToastMessage, User } from './types';
import { appendFolderIfMissing, applyAssignment, type FolderActions } from './folders';
import { applyTheme, DEFAULT_THEME, type ThemeCustom } from './themes';
import './styles.css';
import RavenMark from './components/RavenMark';

type ModalType = 'invite' | 'character-create' | 'element' | 'link' | 'members' | 'templates' | 'dice-systems' | 'theme' | null;
type Point = { x: number; y: number };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const makeId = () => typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'local-' + Date.now() + '-' + Math.random().toString(16).slice(2);
/** Décalage appliqué aux éléments collés (Ctrl+V) par rapport à leur source. */
const PASTE_OFFSET = 32;

function ToolButton({ icon: Icon, label, active, onClick, disabled = false }: { icon: LucideIcon; label: string; active?: boolean; onClick: () => void; disabled?: boolean }) {
  return <button className={'tool-button ' + (active ? 'active' : '')} title={label} aria-label={label} aria-pressed={active} onClick={onClick} disabled={disabled}><Icon size={17} strokeWidth={1.8} /></button>;
}

export default function HugginnApp({ roomId, user, onExit, onAdmin }: { roomId: string; user: User; onExit: () => void; onAdmin?: () => void }) {
  const [room, setRoom] = useState<RoomState | null>(null);
  const roomRef = useRef<RoomState | null>(null);
  roomRef.current = room;
  // Droits MJ contextuels : dérivés de la projection de salle (le serveur
  // calcule isGm via campaign.gmId). Un admin n'est MJ que dans les campagnes
  // où il a été assigné ; ailleurs il est simple joueur.
  const isGm = room?.isGm ?? false;
  const [tool, setTool] = useState<Tool>('select');
  const [shapePresetId, setShapePresetId] = useState(SHAPE_PRESETS[0].id);
  // Couleurs par défaut de la barre d'outils : réglage local par utilisateur,
  // persisté dans localStorage (jamais synchronisé), comme le volume.
  const [boardColors, setBoardColors] = useState<BoardColors>(() => loadBoardColors(typeof localStorage === 'undefined' ? { getItem: () => null } : localStorage, user.id));
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedIdsRef = useRef<string[]>([]);
  selectedIdsRef.current = selectedIds;
  // Champ fichier caché derrière le bouton « Importer une image » de la barre d'outils.
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const activeCardIdRef = useRef<string | null>(null);
  activeCardIdRef.current = activeCardId;
  const [openPanels, setOpenPanels] = useState<RailPanel[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalType>(null);
  const [sceneModal, setSceneModal] = useState<{ mode: 'create' } | { mode: 'edit'; sceneId: string } | null>(null);
  const [activeCharacterId, setActiveCharacterId] = useState<string | null>(null);
  const [characterTemplates, setCharacterTemplates] = useState<CharacterTemplate[]>([]);
  const [characterTemplatesLoading, setCharacterTemplatesLoading] = useState(true);
  const [characterTemplatesError, setCharacterTemplatesError] = useState('');
  const characterTemplatesRequestRef = useRef(0);
  const [campaignMembers, setCampaignMembers] = useState<User[]>([]);
  const [campaignMembersLoading, setCampaignMembersLoading] = useState(false);
  const campaignMembersRequestRef = useRef(0);
  // MJ : gestion des accès et templates depuis le panel Paramètres.
  const [availableUsers, setAvailableUsers] = useState<User[]>([]);
  const [availableUsersLoading, setAvailableUsersLoading] = useState(false);
  const [availableTemplates, setAvailableTemplates] = useState<CharacterTemplate[]>([]);
  const [availableTemplatesLoading, setAvailableTemplatesLoading] = useState(false);
  const [editingElementId, setEditingElementId] = useState<string | null>(null);
  const editingElementIdRef = useRef<string | null>(null);
  editingElementIdRef.current = editingElementId;
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<Presence[]>([]);
  const [self, setSelf] = useState<Presence | null>(null);
  const [camera, setCamera] = useState<Camera>({ x: 30, y: 25, scale: 0.65 });
  const [fitSignal, setFitSignal] = useState(0);
  const [centerRequest, setCenterRequest] = useState<BoardCenterRequest | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [throwQueue, setThrowQueue] = useState<DiceRoll[]>([]);
  const [unreadRolls, setUnreadRolls] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  // Macro en cours : une seule à la fois, et une seule modale de saisie ouverte.
  const macroRunningRef = useRef(false);
  // Erreurs de sauvegarde déjà notifiées par saveCharacter (pas de double toast).
  const macroNotifiedErrorsRef = useRef(new WeakSet<object>());
  const [macroPrompt, setMacroPrompt] = useState<{ id: number; request: MacroPromptRequest } | null>(null);
  const macroPromptResolverRef = useRef<{ resolve: (value: unknown) => void; reject: (error: Error) => void } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const socketGenerationRef = useRef(0);
  const currentSceneIdRef = useRef<string | null>(null);
  const sceneNavigationRef = useRef(0);
  const pastRef = useRef<BoardElement[][]>([]);
  const futureRef = useRef<BoardElement[][]>([]);
  const lastRollIdRef = useRef<string | null>(null);
  const lastMessageIdRef = useRef<string | null>(null);
  const openPanelsRef = useRef<RailPanel[]>([]);
  openPanelsRef.current = openPanels;
  const selfRef = useRef<Presence | null>(null);
  selfRef.current = self;
  const cursorLastRef = useRef(0);
  // Patchs optimistes en attente de confirmation serveur (seq = 0 : geste en
  // cours non envoyé). Réappliqués sur les états entrants jusqu'à l'ack du
  // serveur, pour que l'écho de nos propres envois ne fasse pas « reculer »
  // l'élément (voir roomPatches.ts).
  const pendingPatchesRef = useRef<PendingPatches>(new Map());
  // Séquence de mutation courante, propre à la connexion WebSocket (reset à chaque connexion).
  const mutationSeqRef = useRef(0);

  // Une suppression distante ne doit pas laisser un panel de fiche vide ouvert.
  useEffect(() => {
    if (!room || !activeCharacterId || room.characters.some((character) => character.id === activeCharacterId)) return;
    setActiveCharacterId(null);
    setOpenPanels((current) => current.filter((panel) => panel !== 'character'));
  }, [room, activeCharacterId]);

  const notify = useCallback((text: string, kind: 'success' | 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current.slice(-3), { id, text, kind }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 3600);
  }, []);

  // Snackbars éphémères au-dessus de la saisie rapide : jets de dés et
  // messages reçus quand le panel destination est fermé.
  const [snackbars, setSnackbars] = useState<SnackbarMessage[]>([]);
  const dismissSnackbar = useCallback((id: number) => {
    setSnackbars((current) => current.filter((snackbar) => snackbar.id !== id));
  }, []);
  const pushSnackbar = useCallback((snackbar: Omit<SnackbarMessage, 'id'>) => {
    const id = Date.now() + Math.random();
    setSnackbars((current) => [...current.slice(-2), { ...snackbar, id }]);
    window.setTimeout(() => dismissSnackbar(id), 6000);
  }, [dismissSnackbar]);

  const send = useCallback((payload: Record<string, unknown>) => {
    const socket = wsRef.current;
    if (socket?.readyState === WebSocket.OPEN) { socket.send(JSON.stringify(payload)); return true; }
    return false;
  }, []);

  // --- Thème graphique de la campagne ---------------------------------------
  // Donnée de campagne diffusée par le serveur : chaque client l'applique à
  // son document dès que la projection de salle la porte. En quittant la
  // campagne, on rend la main au thème standard.
  const roomTheme = room?.theme;
  const roomThemeCustom = room?.themeCustom;
  // Clé stable : on ne réapplique pas le thème à chaque diffusion si la
  // personnalisation n'a pas changé (préserve l'aperçu live de la modale).
  const roomThemeCustomKey = JSON.stringify(roomThemeCustom ?? null);
  useEffect(() => {
    if (roomTheme) applyTheme(roomTheme, roomThemeCustom);
  }, [roomTheme, roomThemeCustomKey]);
  useEffect(() => () => applyTheme(DEFAULT_THEME), []);

  // Titre de l'onglet : « Hugginn » seul hors campagne, « Hugginn - <nom> »
  // dans une campagne. On rend la main au titre simple en quittant la salle.
  const roomName = room?.name ?? '';
  useEffect(() => {
    document.title = roomName ? `Hugginn - ${roomName}` : 'Hugginn';
    return () => { document.title = 'Hugginn'; };
  }, [roomName]);

  // --- Lecture musicale diffusée -------------------------------------------
  // Un seul élément audio par client : la piste et la lecture sont décidées par
  // l'administrateur (état de la campagne), le volume reste local à chacun.
  const [musicVolume, setMusicVolume] = useState(() => loadMusicVolume(typeof localStorage === 'undefined' ? { getItem: () => null } : localStorage, user.id));
  const musicVolumeRef = useRef(musicVolume);
  musicVolumeRef.current = musicVolume;
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [audioRetry, setAudioRetry] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCacheRef = useRef(new Map<string, string>());
  const lastPlaybackRef = useRef({ trackId: null as string | null, playing: false, retry: -1 });

  // Création du lecteur audio et libération des URL objet à la sortie de la campagne.
  useEffect(() => {
    const audio = new Audio();
    audio.loop = true; // ambiance de table : la piste tourne jusqu'à l'arrêt du MJ
    audio.preload = 'auto';
    audio.volume = musicVolumeRef.current;
    audioRef.current = audio;
    lastPlaybackRef.current = { trackId: null, playing: false, retry: -1 };
    const cache = audioCacheRef.current;
    return () => {
      audio.pause();
      audioRef.current = null;
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    };
  }, [roomId]);

  // Volume local : appliqué au lecteur et persisté par utilisateur.
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = musicVolume;
    if (typeof localStorage !== 'undefined') saveMusicVolume(localStorage, user.id, musicVolume);
  }, [musicVolume, user.id]);

  // Couleurs de la barre d'outils : persistées par utilisateur.
  useEffect(() => {
    if (typeof localStorage !== 'undefined') saveBoardColors(localStorage, user.id, boardColors);
  }, [boardColors, user.id]);

  const musicPlayback = room?.musicPlayback;
  const playbackTrackId = musicPlayback?.playing ? musicPlayback.trackId : null;
  const playbackPlaying = musicPlayback?.playing === true;

  // Synchronise le lecteur sur la lecture diffusée. Ne rejoue pas à chaque
  // diffusion d'état : uniquement quand la piste, la lecture ou un retry change.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const last = lastPlaybackRef.current;
    if (last.trackId === playbackTrackId && last.playing === playbackPlaying && last.retry === audioRetry) return;
    lastPlaybackRef.current = { trackId: playbackTrackId, playing: playbackPlaying, retry: audioRetry };
    if (!playbackPlaying || !playbackTrackId) {
      audio.pause();
      audio.currentTime = 0;
      setAudioBlocked(false);
      return;
    }
    let cancelled = false;
    const startPlayback = async () => {
      try {
        let url = audioCacheRef.current.get(playbackTrackId);
        if (!url) {
          url = await fetchMusicAudioUrl(roomId, playbackTrackId);
          if (cancelled) { URL.revokeObjectURL(url); return; }
          audioCacheRef.current.set(playbackTrackId, url);
        }
        if (cancelled) return;
        if (audio.dataset.trackId !== playbackTrackId) {
          audio.src = url;
          audio.dataset.trackId = playbackTrackId;
          audio.currentTime = 0;
        }
        audio.volume = musicVolumeRef.current;
        await audio.play();
        if (!cancelled) setAudioBlocked(false);
      } catch (error) {
        if (cancelled) return;
        // Autoplay bloqué tant que l'utilisateur n'a pas interagi avec la page :
        // un bouton « Activer le son » propose de relancer la lecture.
        if (error instanceof DOMException && error.name === 'NotAllowedError') setAudioBlocked(true);
        else notify('Impossible de lire cette musique.', 'error');
      }
    };
    void startPlayback();
    return () => { cancelled = true; };
  }, [playbackTrackId, playbackPlaying, audioRetry, roomId, notify]);

  const changeMusicVolume = useCallback((volume: number) => setMusicVolume(clampVolume(volume)), []);
  const enableAudio = useCallback(() => setAudioRetry((value) => value + 1), []);

  const playMusic = useCallback((trackId: string) => {
    // Optimiste : la diffusion serveur confirmera (ou le repli HTTP préviendra).
    setRoom((current) => current ? { ...current, musicPlayback: { trackId, playing: true, startedAt: new Date().toISOString(), startedBy: selfRef.current?.name || user.displayName } } : current);
    if (!send({ type: 'music:playback', trackId, playing: true })) {
      setMusicPlaybackRequest(roomId, trackId, true).catch((error) => notify(error.message, 'error'));
    }
  }, [send, roomId, notify, user.displayName]);

  const stopMusic = useCallback(() => {
    setRoom((current) => current ? { ...current, musicPlayback: { trackId: null, playing: false, startedAt: null, startedBy: null } } : current);
    if (!send({ type: 'music:playback', trackId: null, playing: false })) {
      setMusicPlaybackRequest(roomId, null, false).catch((error) => notify(error.message, 'error'));
    }
  }, [send, roomId, notify]);

  // --- Thème graphique (MJ) ---------------------------------------------------
  const changeTheme = useCallback((theme: ThemeId) => {
    if (!isGm) { notify('Seul le MJ peut changer le thème de la campagne.', 'error'); return; }
    // Optimiste : la diffusion serveur confirmera (ou le repli HTTP préviendra).
    // Changer de thème efface la personnalisation des couleurs (côté serveur aussi).
    setRoom((current) => current ? { ...current, theme, themeCustom: null } : current);
    if (!send({ type: 'theme:set', theme })) {
      setThemeRequest(roomId, { theme }).catch((error) => notify(error.message, 'error'));
    }
  }, [send, roomId, notify, isGm]);

  const saveThemeCustom = useCallback((custom: ThemeCustom | null) => {
    if (!isGm) { notify('Seul le MJ peut personnaliser les couleurs du thème.', 'error'); return; }
    setRoom((current) => current ? { ...current, themeCustom: custom } : current);
    if (!send({ type: 'theme:set', custom })) {
      setThemeRequest(roomId, { custom }).catch((error) => notify(error.message, 'error'));
    }
  }, [send, roomId, notify, isGm]);

  const uploadMusic = useCallback(async (files: { file: File; name: string }[]) => {
    let added = 0;
    for (const { file, name } of files) {
      try {
        const dataUrl = await fileToDataUrl(file);
        const track = await uploadMusicTrackRequest(roomId, { name, dataUrl });
        added += 1;
        // Sans WebSocket, la diffusion n'arrive pas : on ajoute la réponse locale.
        setRoom((current) => current && !(current.musicTracks ?? []).some((entry) => entry.id === track.id)
          ? { ...current, musicTracks: [...(current.musicTracks ?? []), track] }
          : current);
      } catch (error) {
        notify(error instanceof Error ? error.message : `Impossible d'ajouter ${file.name}.`, 'error');
      }
    }
    if (added) notify(`${added} musique${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''} à la bibliothèque.`, 'success');
  }, [roomId, notify]);

  const renameMusic = useCallback(async (trackId: string, name: string) => {
    try {
      const track = await renameMusicTrackRequest(roomId, trackId, name);
      setRoom((current) => current ? { ...current, musicTracks: (current.musicTracks ?? []).map((entry) => entry.id === trackId ? track : entry) } : current);
      notify('Musique renommée.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Renommage impossible.', 'error');
      throw error;
    }
  }, [roomId, notify]);

  const deleteMusic = useCallback((trackId: string) => {
    setRoom((current) => current ? {
      ...current,
      musicTracks: (current.musicTracks ?? []).filter((entry) => entry.id !== trackId),
      // La piste supprimée était peut-être en cours de diffusion.
      musicPlayback: current.musicPlayback?.trackId === trackId
        ? { trackId: null, playing: false, startedAt: null, startedBy: null }
        : current.musicPlayback,
    } : current);
    if (!send({ type: 'music:track:delete', id: trackId })) {
      deleteMusicTrackRequest(roomId, trackId).catch((error) => notify(error.message, 'error'));
    }
  }, [send, roomId, notify]);

  // --- Dossiers de campagne (personnages et musiques), réservés au MJ --------
  // Données partagées : les mutations passent par l'API REST puis la diffusion
  // serveur confirme à toute la campagne ; l'état local est mis à jour dès la
  // réponse pour un affichage immédiat. L'état plié/déplié des dossiers reste
  // un réglage local de chaque client (useCollapsedFolders), jamais synchronisé.

  const folderError = (error: unknown) => notify(error instanceof Error ? error.message : 'Opération impossible.', 'error');

  const buildFolderActions = (
    kind: 'characterFolders' | 'musicFolders' | 'journalFolders',
    requests: {
      create: (name: string) => Promise<Folder>;
      rename: (folderId: string, name: string) => Promise<Folder>;
      remove: (folderId: string) => Promise<{ id: string }>;
      assign: (itemId: string, folderId: string | null) => Promise<unknown>;
    },
    labels: { created: string; renamed: string; deleted: string },
  ): FolderActions | undefined => {
    if (!isGm) return undefined;
    const update = (updater: (folders: Folder[]) => Folder[]) => {
      setRoom((current) => {
        if (!current) return current;
        const next = updater(current[kind] ?? []);
        if (kind === 'characterFolders') return { ...current, characterFolders: next };
        if (kind === 'musicFolders') return { ...current, musicFolders: next };
        return { ...current, journalFolders: next };
      });
    };
    return {
      onCreate: async (name) => {
        try {
          const folder = await requests.create(name);
          // La diffusion WebSocket peut précéder la réponse REST : ne pas
          // ajouter le dossier une seconde fois s'il est déjà là.
          update((folders) => appendFolderIfMissing(folders, folder));
          notify(labels.created, 'success');
        } catch (error) { folderError(error); throw error; }
      },
      onRename: async (folderId, name) => {
        try {
          const folder = await requests.rename(folderId, name);
          update((folders) => folders.map((entry) => (entry.id === folderId ? folder : entry)));
          notify(labels.renamed, 'success');
        } catch (error) { folderError(error); throw error; }
      },
      onDelete: async (folderId) => {
        try {
          await requests.remove(folderId);
          update((folders) => folders.filter((entry) => entry.id !== folderId));
          notify(labels.deleted, 'success');
        } catch (error) { folderError(error); throw error; }
      },
      onAssign: async (itemId, folderId) => {
        try {
          await requests.assign(itemId, folderId);
          update((folders) => applyAssignment(folders, itemId, folderId));
        } catch (error) { folderError(error); throw error; }
      },
    };
  };

  const characterFolderActions = buildFolderActions('characterFolders', {
    create: (name) => createCharacterFolderRequest(roomId, name),
    rename: (folderId, name) => renameCharacterFolderRequest(roomId, folderId, name),
    remove: (folderId) => deleteCharacterFolderRequest(roomId, folderId),
    assign: (itemId, folderId) => assignCharacterFolderRequest(roomId, itemId, folderId),
  }, { created: 'Dossier créé.', renamed: 'Dossier renommé.', deleted: 'Dossier supprimé : ses personnages redeviennent « sans dossier ».' });

  const musicFolderActions = buildFolderActions('musicFolders', {
    create: (name) => createMusicFolderRequest(roomId, name),
    rename: (folderId, name) => renameMusicFolderRequest(roomId, folderId, name),
    remove: (folderId) => deleteMusicFolderRequest(roomId, folderId),
    assign: (itemId, folderId) => assignMusicTrackFolderRequest(roomId, itemId, folderId),
  }, { created: 'Dossier créé.', renamed: 'Dossier renommé.', deleted: 'Dossier supprimé : ses musiques redeviennent « sans dossier ».' });

  const journalFolderActions = buildFolderActions('journalFolders', {
    create: (name) => createJournalFolderRequest(roomId, name),
    rename: (folderId, name) => renameJournalFolderRequest(roomId, folderId, name),
    remove: (folderId) => deleteJournalFolderRequest(roomId, folderId),
    assign: (itemId, folderId) => assignJournalNoteFolderRequest(roomId, itemId, folderId),
  }, { created: 'Dossier créé.', renamed: 'Dossier renommé.', deleted: 'Dossier supprimé : ses notes redeviennent « sans dossier ».' });

  // File des jets à animer en 3D au-dessus de la scène (un à la fois, max 5 en attente).
  const enqueueThrow = useCallback((diceRoll: DiceRoll) => {
    setThrowQueue((current) => [...current.slice(-4), diceRoll]);
  }, []);

  // Ouvrir un panel marque ses notifications comme lues sans fermer les autres.
  const openPanel = useCallback((panel: RailPanel) => {
    setOpenPanels((current) => current.includes(panel) ? current : [...current, panel]);
    if (panel === 'dice') setUnreadRolls(0);
    if (panel === 'chat') setUnreadMessages(0);
  }, []);

  const closeCharacter = useCallback(() => {
    setOpenPanels((current) => current.filter((panel) => panel !== 'character'));
    setActiveCharacterId(null);
  }, []);

  const handlePanel = useCallback((panel: RailPanel | null) => {
    if (panel === null) {
      setOpenPanels([]);
      setSelectedNoteId(null);
      setActiveCardId(null);
      setActiveCharacterId(null);
      return;
    }
    // Panels réservés au MJ (Macro) : aucune porte d'entrée pour les joueurs,
    // que la demande vienne du rail, de la recherche ou d'un raccourci clavier.
    if (!isPanelAllowed(panel, isGm)) return;
    if (openPanelsRef.current.includes(panel)) {
      setOpenPanels((current) => current.filter((id) => id !== panel));
      if (panel === 'journal') setSelectedNoteId(null);
      if (panel === 'character') setActiveCharacterId(null);
      return;
    }
    openPanel(panel);
  }, [openPanel, isGm]);

  const receiveRoom = useCallback((next: RoomState, ack = 0) => {
    const previous = roomRef.current;
    if (previous && next.revision < previous.revision) return;
    const sceneChanged = Boolean(previous && previous.sceneId !== next.sceneId);
    if (sceneChanged) {
      // Un board est propre à sa scène : aucun état transitoire ne doit traverser.
      pendingPatchesRef.current.clear();
      pastRef.current = [];
      futureRef.current = [];
      setSelectedIds([]);
      setEditingElementId(null);
      setActiveCharacterId(null);
      setOpenPanels((current) => current.filter((panel) => panel !== 'character'));
      setActiveCardId(null);
      setModal(null);
      setSceneModal(null);
      setCenterRequest(null);
      setPresence([]);
      setSelf((current) => current ? { ...current, sceneId: next.sceneId, cursor: null } : current);
      setFitSignal((value) => value + 1);
    }
    // Purge les sélections qui ne pointent plus vers un élément existant
    // (suppression par un autre joueur, changement de scène…).
    setSelectedIds((current) => {
      const next2 = current.filter((id) => next.elements.some((element) => element.id === id));
      return next2.length === current.length ? current : next2;
    });
    setActiveCardId((current) => current && !next.elements.some((element) => element.id === current) ? null : current);
    setEditingElementId((current) => current && !next.elements.some((element) => element.id === current) ? null : current);
    // Les patchs confirmés par le serveur (ack) sont retirés ; les autres —
    // geste en cours ou envois pas encore accusés réception — sont réappliqués
    // par-dessus l'état entrant : l'écho de nos propres envois ne fait plus
    // « reculer » l'élément, et les changements des autres joueurs passent.
    confirmPendingPatches(pendingPatchesRef.current, ack);
    next = applyPendingPatches(next, pendingPatchesRef.current);
    currentSceneIdRef.current = next.sceneId;
    setRoom((current) => !current || next.revision >= current.revision ? next : current);
  }, []);

  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | undefined;
    currentSceneIdRef.current = null;
    sceneNavigationRef.current += 1;
    setRoom(null); setConnected(false); setPresence([]); setSelf(null);
    getRoom(roomId).then((state) => {
      if (!disposed) receiveRoom(state);
    }).catch((error) => {
      // Repli hors ligne uniquement sur erreur réseau ; une erreur d'authentification
      // (401/403) est gérée par le contexte de session, pas par le mode démo.
      if (!disposed && !error?.status) receiveRoom(createDemoRoom());
    });
    const connect = () => {
      if (disposed) return;
      const generation = ++socketGenerationRef.current;
      let socket: WebSocket;
      try { socket = new WebSocket(socketUrl(roomId, user.displayName, currentSceneIdRef.current)); } catch { reconnectTimer = window.setTimeout(connect, 2000); return; }
      wsRef.current = socket;
      // Nouvelle connexion : le serveur repart de zéro sur les accusés de
      // réception, la numérotation des mutations repart donc de zéro aussi.
      mutationSeqRef.current = 0;
      socket.onopen = () => { if (!disposed) setConnected(true); };
      socket.onmessage = (event) => {
        if (disposed || generation !== socketGenerationRef.current) return;
        let payload: any;
        try { payload = JSON.parse(event.data); } catch { return; }
        if (payload.type === 'init') {
          const resolution = resolveInit(roomRef.current, currentSceneIdRef.current, payload.state);
          const selfSceneId = resolution.action === 'join' ? resolution.sceneId : resolution.action === 'accept' ? payload.state.sceneId : currentSceneIdRef.current;
          setSelf({ ...payload.self, sceneId: selfSceneId });
          if (resolution.action === 'ignore') return;
          if (resolution.action === 'join') {
            socket.send(JSON.stringify({ type: 'scene:join', sceneId: resolution.sceneId }));
            return;
          }
          // Init = resynchronisation autoritaire sur une connexion neuve :
          // les patchs optimistes en attente ne survivent pas.
          pendingPatchesRef.current.clear();
          receiveRoom(payload.state); setPresence(payload.presence || []); setConnected(true);
          lastRollIdRef.current = payload.state.rolls?.[payload.state.rolls.length - 1]?.id || null;
          lastMessageIdRef.current = payload.state.messages?.[payload.state.messages.length - 1]?.id || null;
        } else if (payload.type === 'state') {
          const latestRoll = payload.state.rolls?.[payload.state.rolls.length - 1] as DiceRoll | undefined;
          if (latestRoll && latestRoll.id !== lastRollIdRef.current) {
            lastRollIdRef.current = latestRoll.id;
            if (roomRef.current) {
              enqueueThrow(latestRoll);
              const dicePanelOpen = openPanelsRef.current.includes('dice');
              // Snackbar au-dessus de la saisie rapide quand le panel Dés est fermé.
              if (!dicePanelOpen) {
                pushSnackbar({
                  kind: 'roll',
                  author: latestRoll.author,
                  roll: latestRoll,
                  avatar: latestRoll.avatar,
                  color: latestRoll.color,
                });
              }
              // Badge « non lu » sur l'icône dés : panel fermé et jet d'un autre joueur.
              if (!dicePanelOpen && latestRoll.author !== (selfRef.current?.name || user.displayName)) {
                setUnreadRolls((count) => count + 1);
              }
            }
          }
          const latestMessage = payload.state.messages?.[payload.state.messages.length - 1] as ChatMessage | undefined;
          if (latestMessage && latestMessage.id !== lastMessageIdRef.current) {
            lastMessageIdRef.current = latestMessage.id;
            if (roomRef.current) {
              const chatPanelOpen = openPanelsRef.current.includes('chat');
              const ownMessage = latestMessage.author === (selfRef.current?.name || user.displayName);
              // Snackbar quand le panel Chat est fermé, comme pour les jets de dés.
              if (!chatPanelOpen) {
                pushSnackbar({
                  kind: 'message',
                  author: latestMessage.author,
                  text: latestMessage.text,
                  avatar: latestMessage.avatar,
                  color: latestMessage.color,
                });
              }
              // Badge « non lu » sur l'icône chat : panel fermé et message d'un autre.
              if (!chatPanelOpen && !ownMessage) {
                setUnreadMessages((count) => count + 1);
              }
            }
          }
          receiveRoom(payload.state, typeof payload.ack === 'number' ? payload.ack : 0);
        } else if (payload.type === 'scene:activated') {
          notify(`${payload.by || 'Le MJ'} a activé « ${payload.sceneName} ». Tous les joueurs sont déplacés.`, 'info');
        } else if (payload.type === 'scene:changed') {
          if (payload.reason === 'visibility') notify(`Cette scène n’est plus accessible. Retour à « ${payload.sceneName} ».`, 'info');
        } else if (payload.type === 'presence') {
          const nextPresence = (payload.presence || []) as Presence[];
          setPresence(nextPresence);
          // Garde « self » aligné sur la présence diffusée (couleur de dés, nom, rôle…).
          setSelf((current) => {
            if (!current) return current;
            const me = nextPresence.find((player) => player.id === current.id);
            return me ? { ...current, name: me.name, role: me.role, avatar: me.avatar, color: me.color, diceColor: me.diceColor, userId: me.userId } : current;
          });
        }
        else if (payload.type === 'cursor') setPresence((current) => current.map((player) => player.id === payload.id ? { ...player, cursor: payload.cursor } : player));
        else if (payload.type === 'error') {
          notify(payload.error || 'Erreur de synchronisation', 'error');
          // Mutation rejetée (élément verrouillé, supprimé…) : on abandonne les
          // patchs optimistes de cette séquence et on se resynchronise sur
          // l'état autoritaire, sinon ils resteraient affichés indéfiniment.
          if (typeof payload.seq === 'number' && payload.seq > 0) {
            dropPendingSeq(pendingPatchesRef.current, payload.seq);
            const sceneId = currentSceneIdRef.current;
            getRoom(roomId, sceneId).then((state) => { if (!disposed) receiveRoom(state); }).catch(() => undefined);
          }
        }
      };
      socket.onclose = () => {
        if (disposed || generation !== socketGenerationRef.current) return;
        setConnected(false); wsRef.current = null; reconnectTimer = window.setTimeout(connect, 1800);
      };
      socket.onerror = () => { if (generation === socketGenerationRef.current) socket.close(); };
    };
    connect();
    return () => { disposed = true; socketGenerationRef.current += 1; if (reconnectTimer) window.clearTimeout(reconnectTimer); wsRef.current?.close(); wsRef.current = null; };
  }, [notify, roomId, user.displayName, receiveRoom, enqueueThrow, pushSnackbar]);

  const refreshCharacterTemplates = useCallback(async () => {
    const request = ++characterTemplatesRequestRef.current;
    setCharacterTemplatesLoading(true);
    setCharacterTemplatesError('');
    try {
      const templates = await getCharacterTemplates(roomId);
      if (request === characterTemplatesRequestRef.current) setCharacterTemplates(templates);
    } catch (error) {
      if (request === characterTemplatesRequestRef.current) {
        setCharacterTemplates([]);
        setCharacterTemplatesError(error instanceof Error ? error.message : 'Chargement impossible.');
      }
    } finally {
      if (request === characterTemplatesRequestRef.current) setCharacterTemplatesLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    setCharacterTemplates([]);
    void refreshCharacterTemplates();
    return () => { characterTemplatesRequestRef.current += 1; };
  }, [refreshCharacterTemplates]);

  const refreshCampaignMembers = useCallback(async () => {
    if (!isGm) { setCampaignMembers([]); return; }
    const request = ++campaignMembersRequestRef.current;
    setCampaignMembersLoading(true);
    try {
      const members = await getCampaignMembers(roomId);
      if (request === campaignMembersRequestRef.current) setCampaignMembers(members);
    } catch (error) {
      if (request === campaignMembersRequestRef.current) {
        setCampaignMembers([]);
        notify(error instanceof Error ? error.message : 'Impossible de charger les membres.', 'error');
      }
    } finally {
      if (request === campaignMembersRequestRef.current) setCampaignMembersLoading(false);
    }
  }, [roomId, isGm, notify]);

  useEffect(() => {
    setCampaignMembers([]);
    void refreshCampaignMembers();
    return () => { campaignMembersRequestRef.current += 1; };
  }, [refreshCampaignMembers]);

  // --- Gestion des accès et templates par le MJ (panel Paramètres) ---

  const openMembersManagement = useCallback(async () => {
    setModal('members');
    setAvailableUsersLoading(true);
    try {
      const users = await getAvailableUsers(roomId);
      setAvailableUsers(users);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Impossible de charger les utilisateurs.', 'error');
    } finally {
      setAvailableUsersLoading(false);
    }
  }, [roomId, notify]);

  const saveMembersManagement = useCallback(async (userIds: string[]) => {
    await setRoomMembers(roomId, userIds);
    await refreshCampaignMembers();
    notify('Accès à la campagne mis à jour.', 'success');
  }, [roomId, refreshCampaignMembers, notify]);

  const openTemplatesManagement = useCallback(async () => {
    setModal('templates');
    setAvailableTemplatesLoading(true);
    try {
      const templates = await getAvailableTemplates(roomId);
      setAvailableTemplates(templates);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Impossible de charger les templates.', 'error');
    } finally {
      setAvailableTemplatesLoading(false);
    }
  }, [roomId, notify]);

  const saveTemplatesManagement = useCallback(async (templateIds: string[]) => {
    await setRoomTemplates(roomId, templateIds);
    await refreshCharacterTemplates();
    notify('Templates de la campagne mis à jour.', 'success');
  }, [roomId, refreshCharacterTemplates, notify]);

  const saveDiceSystems = useCallback(async (systems: unknown[]) => {
    const updated = await setRoomDiceSystems(roomId, systems);
    setRoom((current) => current ? { ...current, diceSystems: updated } : current);
    notify('Systèmes de dés mis à jour.', 'success');
  }, [roomId, notify]);

  const remember = useCallback(() => {
    const current = roomRef.current;
    if (!current) return;
    pastRef.current = [...pastRef.current.slice(-29), current.elements];
    futureRef.current = [];
  }, []);

  const addElement = useCallback((element: BoardElement) => {
    const sceneId = roomRef.current?.sceneId;
    if (!sceneId) { notify('Créez ou sélectionnez une scène avant de modifier le tableau.', 'error'); return; }
    remember();
    // Une carte emporte sa note de contenu : l'ajouter localement dès la création
    // pour que le panel puisse s'ouvrir avant la diffusion serveur.
    const cardNoteId = element.type === 'card' && typeof element.data.noteId === 'string' ? element.data.noteId : null;
    setRoom((current) => {
      if (!current || current.sceneId !== sceneId) return current;
      const next: RoomState = {
        ...current,
        elements: [...current.elements.filter((item) => item.id !== element.id), element],
        board: expandBoardForElement(current.board, element),
      };
      if (cardNoteId && !current.notes.some((note) => note.id === cardNoteId)) {
        const now = new Date().toISOString();
        next.notes = [...current.notes, { id: cardNoteId, title: String(element.data.label || 'Nouvelle carte'), content: '', author: selfRef.current?.name || user.displayName, createdAt: now, updatedAt: now, kind: 'card' }];
      }
      return next;
    });
    if (!send({ type: 'element:add', element, sceneId })) createElement(roomId, element, sceneId).catch((error) => notify(error.message, 'error'));
  }, [remember, send, notify, roomId, user.displayName]);

  const updateElement = useCallback((id: string, patch: Partial<BoardElement>, sync = true) => {
    const sceneId = roomRef.current?.sceneId;
    if (!sceneId) return;
    if (sync && patch.data) remember();
    setRoom((current) => {
      if (!current || current.sceneId !== sceneId) return current;
      let changed: BoardElement | undefined;
      const elements = current.elements.map((item) => {
        if (item.id !== id) return item;
        changed = { ...item, ...patch, id: item.id, data: { ...item.data, ...(patch.data || {}) } };
        return changed;
      });
      return { ...current, elements, board: changed ? expandBoardForElement(current.board, changed) : current.board };
    });
    if (!sync) {
      // Geste en cours (redimensionnement) : patch optimiste non envoyé (seq = 0).
      recordPendingPatches(pendingPatchesRef.current, [{ id, patch }], 0);
      return;
    }
    const seq = ++mutationSeqRef.current;
    if (send({ type: 'element:update', id, patch, sceneId, seq })) {
      recordPendingPatches(pendingPatchesRef.current, [{ id, patch }], seq);
    } else {
      // Repli HTTP : pas d'ack WebSocket, le patch reste en attente (seq = 0)
      // jusqu'à la prochaine resynchronisation autoritaire.
      recordPendingPatches(pendingPatchesRef.current, [{ id, patch }], 0);
      updateElementRequest(roomId, id, patch, sceneId).catch((error) => notify(error.message, 'error'));
    }
  }, [remember, send, notify, roomId]);

  // Les éditions discrètes attendent une confirmation HTTP ; les glissements restent en WebSocket.
  const saveElementDetails = useCallback(async (id: string, patch: Partial<BoardElement>) => {
    const sceneId = roomRef.current?.sceneId;
    if (!sceneId) throw new Error('Aucune scène sélectionnée.');
    try {
      const updated = await updateElementRequest(roomId, id, patch, sceneId);
      setRoom((current) => {
        if (!current || current.sceneId !== sceneId) return current;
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
  }, [notify, roomId]);

  const deleteElements = useCallback((ids: string[]) => {
    const sceneId = roomRef.current?.sceneId;
    if (!sceneId || !ids.length) return;
    remember();
    const current = roomRef.current;
    // Cascade : les liens attachés aux éléments supprimés partent avec eux.
    // Seules les racines sont envoyées au serveur (qui cascade aussi) pour
    // éviter un 404 sur un lien déjà emporté par la suppression de son extrémité.
    const { roots, all } = current ? planCascadeDelete(current.elements, ids) : { roots: ids, all: ids };
    // Les notes de contenu des cartes supprimées partent avec elles.
    const removedNoteIds = new Set(
      (current?.elements || [])
        .filter((element) => all.includes(element.id) && element.type === 'card' && typeof element.data.noteId === 'string')
        .map((element) => String(element.data.noteId))
        .filter((noteId) => current?.notes.some((note) => note.id === noteId && note.kind === 'card')),
    );
    setRoom((state) => state?.sceneId === sceneId ? {
      ...state,
      elements: state.elements.filter((item) => !all.includes(item.id)),
      notes: state.notes.filter((note) => !removedNoteIds.has(note.id)),
    } : state);
    setSelectedIds((state) => state.filter((id) => !all.includes(id)));
    if (activeCardIdRef.current && all.includes(activeCardIdRef.current)) {
      setActiveCardId(null);
      setOpenPanels((panels) => panels.filter((panel) => panel !== 'card'));
    }
    if (editingElementIdRef.current && all.includes(editingElementIdRef.current)) {
      setEditingElementId(null);
      setModal(null);
    }
    for (const id of roots) {
      if (!send({ type: 'element:delete', id, sceneId })) deleteElementRequest(roomId, id, sceneId).catch((error) => notify(error.message, 'error'));
    }
  }, [remember, send, notify, roomId]);

  /** Patch groupé (glisser multi-éléments, z-order, groupes, verrou) : optimiste
   *  local puis message elements:patch numéroté (seq), avec repli HTTP unitaire.
   *  Pendant un glisser (sync=false), rien ne part au serveur : le geste n'est
   *  synchronisé qu'au relâchement, en une seule fois. Le patch reste en attente
   *  jusqu'à l'ack du serveur pour que l'écho ne fasse pas reculer l'élément. */
  const patchElements = useCallback((patches: ElementPatch[], sync = true, record = false) => {
    const sceneId = roomRef.current?.sceneId;
    if (!sceneId || !patches.length) return;
    if (record || (sync && patches.some((entry) => entry.patch.data))) remember();
    setRoom((current) => (current ? applyElementPatches(current, sceneId, patches) : current));
    if (!sync) {
      recordPendingPatches(pendingPatchesRef.current, patches, 0);
      return;
    }
    const seq = ++mutationSeqRef.current;
    if (send({ type: 'elements:patch', patches, sceneId, seq })) {
      recordPendingPatches(pendingPatchesRef.current, patches, seq);
    } else {
      recordPendingPatches(pendingPatchesRef.current, patches, 0);
      patchElementsRequest(roomId, patches, sceneId).catch((error) => notify(error.message, 'error'));
    }
  }, [remember, send, notify, roomId]);

  const selectedUnits = useCallback(() => {
    const current = roomRef.current;
    return current ? expandIdsToGroups(current.elements, selectedIdsRef.current) : [];
  }, []);

  const arrangeSelection = useCallback((mode: ZOrderMode) => {
    const current = roomRef.current;
    if (!current) return;
    const ids = selectedUnits();
    if (!ids.length) return;
    const next = reorderElements(current.elements, ids, mode);
    const previousZ = new Map(current.elements.map((element) => [element.id, element.z]));
    const patches: ElementPatch[] = next
      .filter((element) => element.z !== previousZ.get(element.id))
      .map((element) => ({ id: element.id, patch: { z: element.z } }));
    if (patches.length) patchElements(patches, true, true);
  }, [patchElements, selectedUnits]);

  const toggleLockSelection = useCallback(() => {
    const current = roomRef.current;
    if (!current) return;
    const ids = selectedUnits();
    if (!ids.length) return;
    const allLocked = ids.every((id) => current.elements.find((element) => element.id === id)?.locked === true);
    patchElements(ids.map((id) => ({ id, patch: { locked: !allLocked } })), true, true);
  }, [patchElements, selectedUnits]);

  const groupSelection = useCallback(() => {
    const current = roomRef.current;
    if (!current) return;
    const ids = selectedUnits();
    if (ids.length < 2) { notify('Sélectionnez au moins deux éléments à grouper (Maj+clic ou rectangle).', 'info'); return; }
    const patches = groupPatches(current.elements, ids, makeId());
    if (patches.length) { patchElements(patches, true, true); notify('Éléments groupés.', 'success'); }
  }, [patchElements, selectedUnits, notify]);

  const ungroupSelection = useCallback(() => {
    const current = roomRef.current;
    if (!current) return;
    const patches = ungroupPatches(current.elements, selectedUnits());
    if (!patches.length) { notify('Aucun groupe dans la sélection.', 'info'); return; }
    patchElements(patches, true, true);
    notify('Groupe dissous.', 'success');
  }, [patchElements, selectedUnits, notify]);

  /** Bascule Ctrl+G : dégroupe si la sélection touche un groupe, groupe sinon. */
  const toggleGroupSelection = useCallback(() => {
    const current = roomRef.current;
    if (!current) return;
    if (selectionHasGroup(current.elements, selectedIdsRef.current)) ungroupSelection();
    else groupSelection();
  }, [groupSelection, ungroupSelection]);

  // --- Presse-papiers du tableau (Ctrl+C / Ctrl+X / Ctrl+V) -----------------
  const clipboardRef = useRef<ClipboardContent | null>(null);

  const copySelection = useCallback((cut: boolean) => {
    const current = roomRef.current;
    if (!current) return;
    const ids = expandIdsToGroups(current.elements, selectedIdsRef.current);
    if (!ids.length) return;
    clipboardRef.current = buildClipboard(current.elements, current.notes, ids);
    const count = clipboardRef.current.elements.length;
    const plural = count > 1 ? 's' : '';
    if (cut) deleteElements(ids);
    notify(cut ? `${count} élément${plural} coupé${plural}.` : `${count} élément${plural} copié${plural} (Ctrl+V pour coller).`, 'success');
  }, [deleteElements, notify]);

  const pasteClipboard = useCallback(() => {
    const clipboard = clipboardRef.current;
    const current = roomRef.current;
    const sceneId = current?.sceneId;
    if (!current || !sceneId) return;
    if (!clipboard || !clipboard.elements.length) { notify('Presse-papiers vide : copiez des éléments avec Ctrl+C.', 'info'); return; }
    const plan = planPaste(clipboard, current.elements, PASTE_OFFSET, makeId);
    if (!plan.elements.length) return;
    remember();
    const cardNotesByElement = new Map(plan.cardNotes.map((note) => [note.elementId, note]));
    const count = plan.elements.length;
    notify(`${count} élément${count > 1 ? 's' : ''} collé${count > 1 ? 's' : ''}.`, 'success');
    // Synchronisation HTTP séquentielle dans l'ordre du plan : les extrémités
    // existent avant leurs liens, et la note d'une carte existe avant d'y
    // recopier son contenu (pas de course WebSocket/HTTP). Pas d'ajout
    // optimiste : chaque diffusion d'état remplace la salle entière, les
    // éléments apparaissent donc au fil des confirmations serveur.
    void (async () => {
      for (const element of plan.elements) {
        try {
          await createElement(roomId, element, sceneId);
          const cardNote = cardNotesByElement.get(element.id);
          if (cardNote && (cardNote.content || cardNote.title !== String(element.data.label ?? ''))) {
            await saveNoteRequest(roomId, { id: cardNote.noteId, title: cardNote.title, content: cardNote.content }, user.displayName);
          }
        } catch (error) {
          notify(error instanceof Error ? error.message : 'Collage impossible.', 'error');
        }
      }
      // Sélection posée une fois les éléments confirmés : les diffusions
      // intermédiaires purgent les ids pas encore créés côté serveur.
      setSelectedIds(plan.elements.map((element) => element.id));
    })();
  }, [remember, notify, roomId, user.displayName]);

  const commitElements = useCallback((elements: BoardElement[], record = true) => {
    const sceneId = roomRef.current?.sceneId;
    if (!sceneId) return;
    if (record) remember();
    setRoom((current) => current?.sceneId === sceneId ? { ...current, elements, board: expandBoardForElements(current.board, elements) } : current);
    if (!send({ type: 'elements:replace', elements, sceneId })) replaceElementsRequest(roomId, elements, sceneId).catch((error) => notify(error.message, 'error'));
  }, [remember, send, notify, roomId]);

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
    const sceneId = roomRef.current?.sceneId;
    if (!sceneId) return;
    setRoom((current) => current?.sceneId === sceneId ? { ...current, board: { ...current.board, ...patch } } : current);
    if (!send({ type: 'board:update', patch, sceneId })) updateBoardRequest(roomId, patch, sceneId).catch((error) => notify(error.message, 'error'));
  }, [send, notify, roomId]);

  const handleFiles = useCallback(async (files: File[], point: Point = { x: 760, y: 470 }) => {
    const sceneId = roomRef.current?.sceneId;
    if (!sceneId) { notify('Sélectionnez une scène avant d’importer une image.', 'error'); return; }
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (!images.length) { notify('Choisissez un fichier image (PNG, JPG, SVG…).', 'error'); return; }
    let added = 0;
    for (const [index, file] of images.entries()) {
      if (roomRef.current?.sceneId !== sceneId) { notify('Import interrompu : vous avez changé de scène.', 'error'); return; }
      if (file.size > 10 * 1024 * 1024) { notify(file.name + ' dépasse la limite de 10 Mo.', 'error'); continue; }
      try {
        // L'image est enregistrée sur disque par le serveur : seule son URL
        // standard rejoint le board (plus de data URL dans le JSON de la
        // salle ni dans les diffusions temps réel).
        const dataUrl = await fileToDataUrl(file);
        const upload = await uploadImageRequest(roomId, { name: file.name, dataUrl });
        // La lecture et l'envoi sont asynchrones : ne jamais ajouter le fichier
        // à une scène différente de celle dans laquelle l’import a été demandé.
        if (roomRef.current?.sceneId !== sceneId) { notify('Import interrompu : vous avez changé de scène.', 'error'); return; }
        addElement({ id: makeId(), type: 'image', x: point.x - 90 + index * 22, y: point.y - 90 + index * 22, width: 180, height: 180, rotation: 0, z: (roomRef.current?.elements.length || 0) + 1, data: { image: upload.url, color: '#d7b46a' } });
        added += 1;
      } catch (error) { notify(error instanceof Error ? error.message : 'Impossible d’importer ' + file.name + '.', 'error'); }
    }
    setModal(null);
    if (added) notify(added + ' image' + (added > 1 ? 's' : '') + ' ajoutée' + (added > 1 ? 's' : '') + ' et partagée' + (added > 1 ? 's' : '') + '.', 'success');
  }, [addElement, notify, roomId]);

  const roll = useCallback((formula: string) => {
    if (!send({ type: 'roll', formula })) {
      rollRequest(roomId, formula, self?.name || user.displayName, self?.diceColor).then((result) => {
        const diceRoll = result as DiceRoll;
        lastRollIdRef.current = diceRoll.id;
        setRoom((current) => current ? { ...current, rolls: [...current.rolls, diceRoll] } : current);
        if (!openPanelsRef.current.includes('dice')) {
          pushSnackbar({
            kind: 'roll',
            author: diceRoll.author,
            roll: diceRoll,
            avatar: diceRoll.avatar,
            color: diceRoll.color,
          });
        }
        enqueueThrow(diceRoll);
      }).catch((error) => notify(error.message, 'error'));
    }
  }, [send, self, notify, user.displayName, roomId, enqueueThrow, pushSnackbar]);

  // Couleur de dés : soi-même, ou n'importe quel joueur pour le MJ (admin).
  const changeDiceColor = useCallback((targetUserId: string | null, color: string) => {
    if (!isValidDiceColor(color)) return;
    const normalized = color.toLowerCase();
    const affectedUserId = targetUserId || self?.userId || null;
    setPresence((current) => current.map((player) => (affectedUserId ? player.userId === affectedUserId : player.id === self?.id) ? { ...player, diceColor: normalized } : player));
    setSelf((current) => current && !targetUserId ? { ...current, diceColor: normalized } : current);
    if (send({ type: 'presence:diceColor', color: normalized, ...(targetUserId ? { userId: targetUserId } : {}) })) return;
    // Repli HTTP : persiste la couleur du compte (appliquée à la reconnexion).
    updateDiceColorRequest(normalized)
      .then(() => notify('Couleur de dés enregistrée — appliquée à la reconnexion.', 'success'))
      .catch((error) => notify(error.message, 'error'));
  }, [self, send, notify]);

  const sendChat = useCallback((text: string) => {
    const optimistic = { id: makeId(), author: self?.name || user.displayName, avatar: self?.avatar || '/avatars/lyra.svg', color: self?.color || '#d7b46a', text, createdAt: new Date().toISOString() };
    setRoom((current) => current ? { ...current, messages: [...current.messages, optimistic] } : current);
    if (!send({ type: 'message:add', text })) apiRequest('/api/rooms/' + roomId + '/messages', { method: 'POST', body: JSON.stringify({ text, author: optimistic.author, avatar: optimistic.avatar, color: optimistic.color }) }).catch((error) => notify(error.message, 'error'));
  }, [self, send, notify, user.displayName, roomId]);

  /** Point d'entrée unique pour les saisies chat (panel Chat et saisie rapide) :
   *  interprète /r, /roll, /m, /msg comme commandes, le reste part en message. */
  const handleChatInput = useCallback((text: string) => {
    const command = parseSearchCommand(text);
    if (command) {
      if (!command.valid) {
        notify(command.kind === 'roll' ? 'Formule de dés vide.' : 'Message vide.', 'error');
        return;
      }
      if (command.kind === 'roll') roll(command.value);
      else sendChat(command.value);
      return;
    }
    sendChat(text);
  }, [roll, sendChat, notify]);

  const saveCharacter = useCallback(async (id: string, patch: Partial<Character>) => {
    const previous = roomRef.current?.characters.find((character) => character.id === id);
    const revision = roomRef.current?.revision;
    setRoom((current) => current ? {
      ...current,
      characters: current.characters.map((character) => character.id === id ? {
        ...character, ...patch, id: character.id,
        stats: { ...character.stats, ...(patch.stats || {}) },
        values: patch.values ? { ...character.values, ...patch.values } : character.values,
      } : character),
    } : current);
    try {
      const updated = await updateCharacterRequest(roomId, id, patch);
      setRoom((current) => {
        // Une diffusion plus récente est déjà autoritaire ; ne pas l'écraser avec
        // une réponse HTTP arrivée plus tard.
        if (!current || current.revision !== revision) return current;
        return { ...current, characters: current.characters.map((character) => character.id === id ? updated : character) };
      });
    } catch (error) {
      setRoom((current) => {
        if (!current || !previous || current.revision !== revision) return current;
        return { ...current, characters: current.characters.map((character) => character.id === id ? previous : character) };
      });
      notify(error instanceof Error ? error.message : 'Enregistrement impossible.', 'error');
      throw error;
    }
  }, [notify, roomId]);

  const assignOwner = useCallback(async (id: string, ownerId: string | null) => {
    try {
      const updated = await assignCharacterOwnerRequest(roomId, id, ownerId);
      setRoom((current) => current ? { ...current, characters: current.characters.map((character) => character.id === id ? updated : character) } : current);
      notify(ownerId ? 'Personnage associé au joueur.' : 'Personnage dissocié.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Association impossible.', 'error');
      throw error;
    }
  }, [roomId, notify]);

  const createCharacter = useCallback(async (payload: { templateId: string; name: string }) => {
    const character = await createCharacterRequest(roomId, payload);
    setRoom((current) => current ? {
      ...current,
      characters: [...current.characters.filter((entry) => entry.id !== character.id), character],
    } : current);
    setActiveCharacterId(character.id);
    setModal(null);
    openPanel('character');
    notify(`Personnage « ${character.name} » créé.`, 'success');
  }, [roomId, notify, openPanel]);

  /** MJ : suppression d'un personnage. Retrait optimiste local puis message
   *  WebSocket (repli HTTP) ; la confirmation et la fermeture de la fiche
   *  ouverte sont gérées par l'appelant. Comme deleteNote, une erreur serveur
   *  est notifiée sans rollback : la prochaine diffusion resynchronise. */
  const deleteCharacter = useCallback((id: string) => {
    setRoom((current) => current ? { ...current, characters: current.characters.filter((entry) => entry.id !== id) } : current);
    if (!send({ type: 'character:delete', id })) {
      deleteCharacterRequest(roomId, id).catch((error) => notify(error.message, 'error'));
    }
  }, [send, roomId, notify]);

  // --- Macros JavaScript du MJ (panel Macro, F8) ---

  const requestMacroPrompt = useCallback((request: MacroPromptRequest): Promise<unknown> => {
    if (macroPromptResolverRef.current) {
      return Promise.reject(new Error('Une saisie est déjà en cours pour une autre macro.'));
    }
    return new Promise((resolve, reject) => {
      macroPromptResolverRef.current = { resolve, reject };
      setMacroPrompt({ id: Date.now(), request });
    });
  }, []);

  const settleMacroPrompt = useCallback((outcome: { value: unknown } | { cancelled: true }) => {
    const resolver = macroPromptResolverRef.current;
    macroPromptResolverRef.current = null;
    setMacroPrompt(null);
    if (!resolver) return;
    if ('cancelled' in outcome) resolver.reject(new MacroCancelledError());
    else resolver.resolve(outcome.value);
  }, []);

  const runMacro = useCallback(async (macro: MacroDefinition) => {
    if (!isGm) { notify('Les macros sont réservées au MJ.', 'error'); return; }
    if (macroRunningRef.current) { notify('Une macro est déjà en cours d’exécution.', 'info'); return; }
    macroRunningRef.current = true;
    try {
      const api = createMacroApi({
        getRoom: () => roomRef.current,
        getUser: () => user,
        updateCharacter: async (id, patch) => {
          try {
            await saveCharacter(id, patch);
          } catch (error) {
            // saveCharacter a déjà notifié l'erreur : la marquer évite un double toast.
            if (error && typeof error === 'object') macroNotifiedErrorsRef.current.add(error);
            throw error;
          }
        },
        roll,
        sendChat,
        notify,
        requestPrompt: requestMacroPrompt,
      });
      const result = await executeMacro(macro.code, api);
      // Une chaîne retournée par la macro devient une notification de succès.
      if (typeof result === 'string' && result.trim()) notify(result, 'success');
    } catch (error) {
      if (error instanceof MacroCancelledError) {
        notify(`Macro « ${macro.name} » annulée.`, 'info');
      } else if (!(error && typeof error === 'object' && macroNotifiedErrorsRef.current.has(error))) {
        notify(`Macro « ${macro.name} » : ${error instanceof Error ? error.message : String(error)}`, 'error');
      }
    } finally {
      macroRunningRef.current = false;
    }
  }, [user, isGm, notify, saveCharacter, roll, sendChat, requestMacroPrompt]);

  // --- Blocs-notes collaboratifs du journal ---

  const saveNote = useCallback((payload: NotePayload) => {
    const author = self?.name || user.displayName;
    const now = new Date().toISOString();
    const optimisticId = payload.id || makeId();
    setRoom((current) => {
      if (!current) return current;
      const notes = current.notes || [];
      const exists = notes.some((note) => note.id === optimisticId);
      const optimistic: JournalNote = { id: optimisticId, title: payload.title.trim() || 'Sans titre', content: payload.content, author, createdAt: now, updatedAt: now };
      const nextNotes = exists ? notes.map((note) => note.id === optimisticId ? { ...note, ...optimistic, createdAt: note.createdAt } : note) : [...notes, optimistic];
      // Le nom affiché d'une carte suit le titre de sa note liée.
      const saved = nextNotes.find((note) => note.id === optimisticId);
      const elements = saved?.kind === 'card'
        ? current.elements.map((element) => element.type === 'card' && element.data.noteId === optimisticId ? { ...element, data: { ...element.data, label: saved.title } } : element)
        : current.elements;
      return { ...current, notes: nextNotes, elements };
    });
    // Par WebSocket, l'état diffusé par le serveur remplace l'optimiste ; sinon repli HTTP.
    if (send({ type: 'note:upsert', note: { ...payload, author } })) return;
    saveNoteRequest(roomId, payload, author).then((saved) => {
      setRoom((current) => {
        if (!current) return current;
        const notes = (current.notes || []).filter((note) => note.id !== optimisticId && note.id !== saved.id);
        return { ...current, notes: [...notes, saved] };
      });
    }).catch((error) => notify(error.message, 'error'));
  }, [self, user.displayName, send, roomId, notify]);

  const deleteNote = useCallback((id: string) => {
    setRoom((current) => current ? { ...current, notes: (current.notes || []).filter((note) => note.id !== id) } : current);
    if (!send({ type: 'note:delete', id })) deleteNoteRequest(roomId, id).catch((error) => notify(error.message, 'error'));
  }, [send, roomId, notify]);

  // MJ : visibilité d'un journal (public, ou privé + joueurs autorisés).
  // Route REST dédiée : action rare du MJ, diffusée ensuite à toute la campagne.
  const saveNoteVisibility = useCallback(async (id: string, patch: { visibility: 'public' | 'private'; allowedUserIds: string[] }) => {
    if (!isGm) throw new Error('Seul le MJ peut changer la visibilité d’un journal.');
    const saved = await updateNoteVisibilityRequest(roomId, id, patch);
    setRoom((current) => current
      ? { ...current, notes: (current.notes || []).map((note) => note.id === id ? { ...note, ...saved } : note) }
      : current);
    notify(patch.visibility === 'private'
      ? 'Journal privé : seuls le MJ et les joueurs cochés y ont accès.'
      : 'Journal public : visible par toute la campagne.', 'success');
  }, [isGm, roomId, notify]);

  const importJournal = useCallback(async (file: File) => {
    const isZip = /\.zip$/i.test(file.name);
    if (!isZip && !/\.(md|markdown)$/i.test(file.name)) {
      throw new Error('Choisissez un fichier .md, .markdown ou .zip.');
    }
    if (isZip && !isGm) throw new Error('L’import ZIP est réservé au MJ, car il crée un dossier de journals.');
    const payload = isZip
      ? { name: file.name, dataUrl: await fileToDataUrl(file) }
      : { name: file.name, content: await file.text() };
    const result = await importJournalRequest(roomId, payload);
    // La diffusion WebSocket peut précéder la réponse REST : n'ajouter que
    // les éléments absents et conserver un état plus récent déjà reçu.
    setRoom((current) => {
      if (!current) return current;
      const notes = [...(current.notes || [])];
      for (const note of result.notes) {
        if (!notes.some((entry) => entry.id === note.id)) notes.push(note);
      }
      return {
        ...current,
        notes,
        journalFolders: result.folder
          ? appendFolderIfMissing(current.journalFolders ?? [], result.folder)
          : current.journalFolders,
      };
    });
    notify(result.folder
      ? `${result.notes.length} journal${result.notes.length > 1 ? 'aux' : ''} importé${result.notes.length > 1 ? 's' : ''} dans le dossier « ${result.folder.name} » (${result.imageCount} image${result.imageCount > 1 ? 's' : ''}).`
      : `Journal « ${result.notes[0]?.title || file.name} » importé.`, 'success');
    return result;
  }, [isGm, roomId, notify]);

  // Création immédiate : l'éditeur collaboratif a besoin de l'identifiant
  // serveur de la note pour ouvrir son canal Yjs.
  const createNote = useCallback(async (): Promise<JournalNote> => {
    const author = self?.name || user.displayName;
    const created = await saveNoteRequest(roomId, { title: 'Sans titre', content: '' }, author);
    setRoom((current) => current && !(current.notes || []).some((note) => note.id === created.id)
      ? { ...current, notes: [...(current.notes || []), created] }
      : current);
    return created;
  }, [roomId, self, user.displayName]);

  const joinScene = useCallback((sceneId: string) => {
    const navigation = ++sceneNavigationRef.current;
    if (sceneId === roomRef.current?.sceneId) return;
    if (send({ type: 'scene:join', sceneId })) return;
    // Pendant le repli HTTP, les anciens init/reconnexions visent déjà la scène
    // demandée. En cas d’échec, on restaure la dernière scène confirmée.
    currentSceneIdRef.current = sceneId;
    getRoom(roomId, sceneId).then((state) => {
      if (navigation === sceneNavigationRef.current) receiveRoom(state);
    }).catch((error) => {
      if (navigation === sceneNavigationRef.current) currentSceneIdRef.current = roomRef.current?.sceneId || null;
      notify(error.message, 'error');
    });
  }, [send, roomId, receiveRoom, notify]);

  const handleCreateScene = useCallback(async (payload: ScenePayload) => {
    const scene = await createSceneRequest(roomId, payload);
    setSceneModal(null);
    notify(`Scène « ${scene.name} » créée avec son propre tableau blanc.`, 'success');
    joinScene(scene.id);
  }, [roomId, joinScene, notify]);

  const handleUpdateScene = useCallback(async (sceneId: string, payload: ScenePayload) => {
    await updateSceneRequest(roomId, sceneId, payload);
    setSceneModal(null);
    notify('Scène mise à jour.', 'success');
    if (wsRef.current?.readyState !== WebSocket.OPEN) {
      const state = await getRoom(roomId, roomRef.current?.sceneId);
      receiveRoom(state);
    }
  }, [roomId, receiveRoom, notify]);

  const handleActivateScene = useCallback(async (sceneId: string) => {
    const scene = roomRef.current?.scenes.find((entry) => entry.id === sceneId);
    if (!scene) return;
    if (scene.visibility === 'private') { notify('Rendez la scène visible par tous avant de déplacer les joueurs.', 'error'); return; }
    if (!window.confirm(`Activer « ${scene.name} » et déplacer tous les joueurs dans cette scène ?`)) return;
    if (send({ type: 'scene:activate', sceneId })) return;
    try {
      const state = await activateSceneRequest(roomId, sceneId);
      receiveRoom(state);
      notify(`Scène « ${scene.name} » activée pour toute la campagne.`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Activation impossible.', 'error');
    }
  }, [send, roomId, receiveRoom, notify]);

  const handleDeleteScene = useCallback(async (sceneId: string) => {
    const scene = roomRef.current?.scenes.find((entry) => entry.id === sceneId);
    if (!scene) return;
    if (!window.confirm(`Supprimer définitivement la scène « ${scene.name} » et son tableau blanc ?`)) return;
    // Par WebSocket, la diffusion serveur replace les clients qui consultaient
    // la scène supprimée (repli sur la scène active) : rien à faire ici.
    if (send({ type: 'scene:delete', sceneId })) return;
    try {
      await deleteSceneRequest(roomId, sceneId);
      // Repli HTTP : pas de diffusion, on resynchronise. Si la scène supprimée
      // était celle consultée, l'URL ?scene= ne répond plus (404) : on recharge
      // sans scène pour atterrir sur la scène active.
      try {
        receiveRoom(await getRoom(roomId, roomRef.current?.sceneId));
      } catch {
        receiveRoom(await getRoom(roomId));
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Suppression impossible.', 'error');
    }
  }, [send, roomId, receiveRoom, notify]);

  const handleCursor = useCallback((point: Point | null) => {
    const now = Date.now();
    if (point && now - cursorLastRef.current < 45) return;
    cursorLastRef.current = now; send({ type: 'cursor', cursor: point });
  }, [send]);

  const openCharacter = useCallback((id: string) => {
    setActiveCharacterId(id);
    setModal(null);
    openPanel('character');
    if (isGm) void refreshCampaignMembers();
  }, [isGm, refreshCampaignMembers, openPanel]);
  const openCharacterCreate = useCallback(() => {
    setModal('character-create');
    // Recharge à chaque ouverture : une importation ou une association faite
    // dans l'admin est immédiatement visible, même sans quitter la campagne.
    void refreshCharacterTemplates();
  }, [refreshCharacterTemplates]);
  const openCard = useCallback((id: string) => {
    const element = roomRef.current?.elements.find((entry) => entry.id === id);
    if (!element || element.type !== 'card') return;
    setActiveCardId(id);
    setSelectedIds((current) => (current.includes(id) ? current : [...current, id]));
    openPanel('card');
  }, [openPanel]);
  const openElement = useCallback((id: string) => {
    const element = roomRef.current?.elements.find((entry) => entry.id === id);
    // Une carte s'édite dans son panel dédié (contenu riche), pas dans la modale.
    if (element?.type === 'card') { openCard(id); return; }
    setSelectedIds([id]); setEditingElementId(id);
    // Un lien a sa propre modale (libellé, courbure, flèches…).
    setModal(element?.type === 'link' ? 'link' : 'element');
  }, [openCard]);
  const createLinkBetween = useCallback((from: string, to: string) => {
    const current = roomRef.current;
    if (!current || from === to) return;
    const id = makeId();
    addElement(createLinkElement(from, to, current.elements.length + 1, id, boardColors.primary));
    setSelectedIds([id]);
    notify('Lien créé — double-cliquez dessus pour ajouter un libellé ou des flèches.', 'success');
  }, [addElement, notify, boardColors]);
  const patchCardData = useCallback((id: string, data: Record<string, unknown>) => {
    updateElement(id, { data }, true);
  }, [updateElement]);
  const closeElementEditor = useCallback(() => { setModal(null); setEditingElementId(null); }, []);
  const centerOnElement = useCallback((elementId: string) => {
    const sceneId = roomRef.current?.sceneId;
    if (sceneId) setCenterRequest({ elementId, sceneId });
  }, []);
  const openJournalNote = useCallback((id: string) => {
    setSelectedNoteId(id);
    openPanel('journal');
  }, [openPanel]);
  /** Suit un lien « Lien vers » EXTERNE au tableau : réutilise les mêmes
   *  actions que la palette de recherche (fiche personnage, note du journal,
   *  scène). Une cible disparue est signalée sans rien casser. */
  const openLinkTarget = useCallback((target: LinkTarget) => {
    const current = roomRef.current;
    if (!current) return;
    if (target.kind === 'character') {
      if (current.characters.some((character) => character.id === target.id)) openCharacter(target.id);
      else notify('Ce personnage n’existe plus.', 'info');
    } else if (target.kind === 'note') {
      if (current.notes.some((note) => note.id === target.id)) openJournalNote(target.id);
      else notify('Cette note n’existe plus.', 'info');
    } else if (target.kind === 'scene') {
      if (current.scenes.some((scene) => scene.id === target.id)) joinScene(target.id);
      else notify('Cette scène n’existe plus ou n’est plus visible.', 'info');
    }
  }, [openCharacter, openJournalNote, joinScene, notify]);
  const closeSearch = useCallback(() => { setSearchOpen(false); setSearchQuery(''); }, []);
  const selectSearchResult = useCallback((result: SearchResult) => {
    if (result.kind === 'panel' && result.panelId) handlePanel(result.panelId);
    else if (result.kind === 'character') openCharacter(result.id);
    else if (result.kind === 'element') {
      const current = roomRef.current;
      const ids = current ? expandIdsToGroups(current.elements, [result.id]) : [result.id];
      setSelectedIds(ids);
      centerOnElement(result.id);
    }
    else if (result.kind === 'scene') {
      if (result.action === 'activate') void handleActivateScene(result.id);
      else joinScene(result.id);
    } else if (result.kind === 'journal') openJournalNote(result.id);
    else if (result.kind === 'music') {
      // Diffusion directe depuis la palette (admin) ; les joueurs ouvrent le panel.
      if (result.action === 'play') {
        playMusic(result.id);
        notify(`« ${result.title} » diffusée pour toute la table.`, 'success');
      } else if (result.action === 'stop') {
        stopMusic();
        notify('Diffusion musicale arrêtée.', 'info');
      } else {
        openPanel('music');
      }
    }
    closeSearch();
  }, [handlePanel, openCharacter, centerOnElement, joinScene, handleActivateScene, openJournalNote, playMusic, stopMusic, openPanel, notify, closeSearch]);
  const runSearchCommand = useCallback((command: SearchCommand) => {
    if (!command.valid) return;
    // Réutiliser les actions des panneaux conserve les replis HTTP, les erreurs
    // et l'animation 3D. On n'ouvre plus le panel destination : le résultat
    // apparaît dans une snackbar si le panel est fermé.
    if (command.kind === 'msg') {
      sendChat(command.value);
    } else {
      roll(command.value);
    }
    closeSearch();
  }, [sendChat, roll, closeSearch]);
  const zoomBy = (factor: number) => setCamera((current) => ({ ...current, scale: clamp(current.scale * factor, 0.05, 4) }));

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      // Recherche flottante : utilisable partout, même depuis un champ de saisie.
      if (event.ctrlKey && (event.key === ' ' || event.code === 'Space')) {
        event.preventDefault();
        setSearchOpen((open) => !open);
        setSearchQuery('');
        return;
      }
      const shortcutPanel = panelForShortcut(event.key) ?? panelForShortcut(event.code);
      if (shortcutPanel) {
        event.preventDefault();
        if (!event.repeat) {
          handlePanel(shortcutPanel);
          if (searchOpen) closeSearch();
        }
        return;
      }
      if (event.key === 'Escape' && searchOpen) { closeSearch(); return; }
      const target = event.target as HTMLElement;
      if (['INPUT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); return; }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g') {
        event.preventDefault();
        // Ctrl+G bascule grouper/dégrouper ; Ctrl+Maj+G force le dégroupage.
        if (!event.repeat) { event.shiftKey ? ungroupSelection() : toggleGroupSelection(); }
        return;
      }
      // Verrouillage de la sélection : Ctrl+Maj+L. Ctrl+L seul est réservé par
      // les navigateurs (barre d'adresse) et ne parvient jamais jusqu'à la page.
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        if (!event.repeat) toggleLockSelection();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.code === 'BracketRight' || event.code === 'BracketLeft')) {
        event.preventDefault();
        if (!event.repeat) {
          const forward = event.code === 'BracketRight';
          arrangeSelection(event.shiftKey ? (forward ? 'front' : 'back') : (forward ? 'forward' : 'backward'));
        }
        return;
      }
      // Presse-papiers du tableau : Ctrl+C / Ctrl+X / Ctrl+V (Cmd sur macOS).
      // Traité avant les raccourcis d'outils à touche seule pour que Ctrl+C
      // ne déclenche plus l'outil Carte (« c »). Les champs de saisie sont
      // déjà exclus plus haut : le copier/coller natif y est préservé.
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === 'c' || key === 'x' || key === 'v') {
          if (key === 'v' || selectedIdsRef.current.length) event.preventDefault();
          if (!event.repeat) {
            if (key === 'c') copySelection(false);
            else if (key === 'x') copySelection(true);
            else pasteClipboard();
          }
          return;
        }
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedIds.length) { event.preventDefault(); deleteElements(selectedIds); return; }
      if (event.key === 'Escape') { if (!modal) { setSelectedIds([]); setEditingElementId(null); } return; }
      // Les outils ne réagissent que lorsque le viewport du tableau a le focus.
      // Les combinaisons Ctrl/Cmd/Alt restent réservées aux autres actions.
      const nextTool = getBoardToolShortcut(event);
      if (nextTool) setTool(nextTool);
    };
    window.addEventListener('keydown', handler); return () => window.removeEventListener('keydown', handler);
  }, [selectedIds, deleteElements, groupSelection, ungroupSelection, toggleGroupSelection, toggleLockSelection, arrangeSelection, undo, redo, modal, searchOpen, closeSearch, handlePanel, copySelection, pasteClipboard]);

  if (!room) return <div className="app-loading"><div className="loading-brand"><RavenMark size={48} /><h1>HUGGINN</h1></div><p>Ouverture de votre table…</p><div className="loading-line"><span /></div></div>;

  const editingElement = room.elements.find((element) => element.id === editingElementId);
  const activeCard = activeCardId ? room.elements.find((element) => element.id === activeCardId && element.type === 'card') ?? null : null;
  const activeCardNote = activeCard && typeof activeCard.data.noteId === 'string'
    ? room.notes.find((note) => note.id === activeCard.data.noteId)
    : undefined;
  const activeCharacter = room.characters.find((character) => character.id === activeCharacterId);
  const characterPanel = activeCharacter ? <CharacterModal
    character={activeCharacter}
    variant="panel"
    roomId={roomId}
    onPopoutError={() => notify('Le navigateur a bloqué la fenêtre. Utilisez Ctrl/Cmd + clic sur « Détacher » pour ouvrir un onglet.', 'error')}
    canEdit={isGm || activeCharacter.canEdit === true || Boolean(activeCharacter.ownerId && activeCharacter.ownerId === user.id)}
    canAssign={isGm}
    canDelete={isGm}
    onDelete={() => {
      if (!window.confirm(`Supprimer définitivement le personnage « ${activeCharacter.name} » ?`)) return;
      deleteCharacter(activeCharacter.id);
      closeCharacter();
    }}
    assignableUsers={campaignMembers}
    assignableUsersLoading={campaignMembersLoading}
    onAssignOwner={(ownerId) => assignOwner(activeCharacter.id, ownerId)}
    onClose={closeCharacter}
    onSave={(patch) => saveCharacter(activeCharacter.id, patch)}
    onRoll={roll}
  /> : null;
  const editingScene = sceneModal?.mode === 'edit' ? room.scenes.find((scene) => scene.id === sceneModal.sceneId) : null;
  const searchCommand = parseSearchCommand(searchQuery);
  const searchResults: SearchResult[] = buildSearchResults(room, searchQuery, isGm, openPanels);

  return <div className="app-shell game-shell">
    <main className="main-shell game-main">
      <section className="board-column game-board-column">
        <div className="board-toolbar"><div className="tool-group"><ToolButton icon={MousePointer2} label="Sélection (V)" active={tool === 'select'} onClick={() => setTool('select')} /><ToolButton icon={Hand} label="Déplacer la vue (H)" active={tool === 'pan'} onClick={() => setTool('pan')} /><span className="toolbar-divider" /><ToolButton icon={Pencil} label="Dessiner (D)" active={tool === 'draw'} onClick={() => setTool('draw')} /><ToolButton icon={Square} label="Forme (R)" active={tool === 'shape'} onClick={() => setTool('shape')} /><select className="shape-preset-select" value={shapePresetId} title="Forme à créer" aria-label="Forme à créer" onChange={(event) => { setShapePresetId(event.target.value); setTool('shape'); }}>{SHAPE_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}</select><ToolButton icon={Gauge} label="Cadran (G)" active={tool === 'gauge'} onClick={() => setTool('gauge')} /><ToolButton icon={StickyNote} label="Note (N)" active={tool === 'note'} onClick={() => setTool('note')} /><ToolButton icon={Type} label="Texte (T)" active={tool === 'text'} onClick={() => setTool('text')} /><ToolButton icon={SquareKanban} label="Carte (C)" active={tool === 'card'} onClick={() => setTool('card')} /><ToolButton icon={Spline} label="Lien (L)" active={tool === 'link'} onClick={() => setTool('link')} /><ToolButton icon={Image} label="Importer une image" onClick={() => imageInputRef.current?.click()} /><span className="toolbar-divider" /><div className="toolbar-colors" role="group" aria-label="Couleurs par défaut des nouveaux éléments"><input type="color" className="toolbar-color" value={boardColors.primary} title="Couleur principale : textes, traits et bordures des nouveaux éléments" aria-label="Couleur principale (textes, traits, bordures)" onChange={(event) => setBoardColors((current) => ({ ...current, primary: event.target.value }))} /><input type="color" className="toolbar-color" value={boardColors.secondary} title="Couleur secondaire : fond des nouvelles formes, cadrans et notes" aria-label="Couleur secondaire (fonds)" onChange={(event) => setBoardColors((current) => ({ ...current, secondary: event.target.value }))} /></div><span className="toolbar-divider" /><ToolButton icon={Trash2} label="Supprimer la sélection (Suppr)" disabled={!selectedIds.length} onClick={() => deleteElements(selectedIds)} /></div><div className="tool-group toolbar-right"><ToolButton icon={Undo2} label="Annuler (Ctrl+Z)" onClick={undo} /><ToolButton icon={Redo2} label="Rétablir (Ctrl+Maj+Z)" onClick={redo} /><span className="toolbar-divider" /><ToolButton icon={Grid3X3} label="Afficher ou masquer la grille" active={room.board.gridVisible} onClick={() => updateBoard({ gridVisible: !room.board.gridVisible })} /></div></div>
        <input ref={imageInputRef} type="file" accept="image/*" multiple hidden onChange={(event) => { const files = Array.from(event.target.files || []); if (files.length) void handleFiles(files); event.target.value = ''; }} />
        <Board key={room.sceneId || 'no-scene'} room={room} tool={tool} onToolChange={setTool} shapePresetId={shapePresetId} boardColors={boardColors} selectedIds={selectedIds} onSelect={setSelectedIds} camera={camera} onCameraChange={setCamera} fitSignal={fitSignal} centerRequest={centerRequest} presence={presence} self={self} onAddElement={addElement} onUpdateElement={updateElement} onPatchElements={patchElements} onEditElement={openElement} onOpenCard={openCard} onDropFiles={handleFiles} onCursor={handleCursor} onToggleLockSelection={toggleLockSelection} onArrangeSelection={arrangeSelection} onGroupSelection={groupSelection} onUngroupSelection={ungroupSelection} onCreateLinkBetween={createLinkBetween} onDeleteSelection={() => deleteElements(selectedIds)} onOpenLinkTarget={openLinkTarget} />
        <div className="board-statusbar"><div><span>{room.scene}</span></div><div className="zoom-controls"><button onClick={() => zoomBy(0.85)} title="Zoom arrière"><Minus size={14} /></button><button className="zoom-value" onClick={() => setFitSignal((value) => value + 1)}>{Math.round(camera.scale * 100)}%</button><button onClick={() => zoomBy(1.18)} title="Zoom avant"><Plus size={14} /></button><span className="toolbar-divider" /><button onClick={() => setFitSignal((value) => value + 1)} title="Ajuster"><Maximize2 size={14} /></button></div></div>
        {!openPanels.includes('chat') && <QuickChatBar snackbars={snackbars} onDismissSnackbar={dismissSnackbar} onSubmit={handleChatInput} />}
      </section>

      <GameRail
        room={room} user={user} presence={presence} self={self} connected={connected}
        openPanels={openPanels} onPanel={handlePanel} unreadRolls={unreadRolls} unreadMessages={unreadMessages}
        selectedNoteId={selectedNoteId} onSelectNote={setSelectedNoteId}
        onRoll={roll} onDiceColor={changeDiceColor} onSendMessage={handleChatInput} onOpenCharacter={openCharacter}
        onCreateCharacter={openCharacterCreate}
        characterPanel={characterPanel}
        characterPanelTitle={activeCharacter?.name}
        onInvite={() => setModal('invite')}
        onManageMembers={isGm ? openMembersManagement : undefined}
        onManageTemplates={isGm ? openTemplatesManagement : undefined}
        onManageDiceSystems={isGm ? () => setModal('dice-systems') : undefined}
        onManageTheme={isGm ? () => setModal('theme') : undefined}
        onSaveNote={saveNote} onDeleteNote={deleteNote} onCreateNote={createNote} onImportJournal={importJournal}
        journalMembers={campaignMembers} onSaveNoteVisibility={saveNoteVisibility}
        characterFolderActions={characterFolderActions} musicFolderActions={musicFolderActions} journalFolderActions={journalFolderActions}
        activeCard={activeCard} cardNote={activeCardNote} onPatchCard={patchCardData} onDeleteCard={(id) => deleteElements([id])}
        onNotify={(message) => notify(message, 'error')}
        onJoinScene={joinScene}
        onCreateScene={() => setSceneModal({ mode: 'create' })}
        onEditScene={(sceneId) => setSceneModal({ mode: 'edit', sceneId })}
        onActivateScene={handleActivateScene}
        onDeleteScene={handleDeleteScene}
        onSceneSettings={() => {
          if (room.sceneId && isGm) setSceneModal({ mode: 'edit', sceneId: room.sceneId });
          else notify(room.sceneVisibility === 'private' ? 'Cette scène est privée.' : 'Cette scène est visible par tous dans la navigation.');
        }}
        onSearch={() => { setSearchQuery(''); setSearchOpen(true); }}
        onExit={onExit} onAdmin={onAdmin}
        musicVolume={musicVolume} onMusicVolume={changeMusicVolume}
        audioBlocked={audioBlocked} onEnableAudio={enableAudio}
        onUploadMusic={uploadMusic} onPlayMusic={playMusic} onStopMusic={stopMusic}
        onRenameMusic={renameMusic} onDeleteMusic={deleteMusic}
        onRunMacro={runMacro}
      />

      {audioBlocked && playbackPlaying && <button type="button" className="music-blocked-float" onClick={enableAudio}>
        <Volume2 size={15} /> Cliquez pour activer le son de la musique
      </button>}

      {searchOpen && <SearchPalette query={searchQuery} results={searchResults} command={searchCommand} onQuery={setSearchQuery} onClose={closeSearch} onSelect={selectSearchResult} onCommand={runSearchCommand} />}
    </main>

    {modal === 'invite' && <InviteModal room={room} onClose={() => setModal(null)} onNotify={notify} />}
    {modal === 'members' && <CampaignMembersModal
      users={availableUsers}
      currentMemberIds={campaignMembers.map((m) => m.id)}
      loading={availableUsersLoading}
      onClose={() => setModal(null)}
      onSave={saveMembersManagement}
    />}
    {modal === 'templates' && <CampaignTemplatesModal
      templates={availableTemplates}
      currentTemplateIds={characterTemplates.map((t) => t.id)}
      loading={availableTemplatesLoading}
      onClose={() => setModal(null)}
      onSave={saveTemplatesManagement}
    />}
    {modal === 'theme' && <ThemeModal room={room} onClose={() => setModal(null)} onSelect={changeTheme} onSaveCustom={saveThemeCustom} />}
    {modal === 'dice-systems' && <DiceSystemsModal systems={room.diceSystems || []} onClose={() => setModal(null)} onSave={saveDiceSystems} />}
    {modal === 'character-create' && <CharacterCreateModal templates={characterTemplates} loading={characterTemplatesLoading} loadError={characterTemplatesError} onRetry={refreshCharacterTemplates} onClose={() => setModal(null)} onCreate={createCharacter} />}
    {modal === 'element' && editingElement && <ElementModal key={editingElement.id} element={editingElement} onClose={closeElementEditor} onSave={(patch) => saveElementDetails(editingElement.id, patch)} />}
    {modal === 'link' && editingElement && editingElement.type === 'link' && <LinkModal key={editingElement.id} element={editingElement} onClose={closeElementEditor} onSave={(patch) => saveElementDetails(editingElement.id, patch)} onDelete={() => { deleteElements([editingElement.id]); closeElementEditor(); }} />}
    {sceneModal?.mode === 'create' && <SceneModal defaultChapter={room.chapter} onClose={() => setSceneModal(null)} onSubmit={handleCreateScene} />}
    {sceneModal?.mode === 'edit' && editingScene && <SceneModal key={editingScene.id} scene={editingScene} onClose={() => setSceneModal(null)} onSubmit={(payload) => handleUpdateScene(editingScene.id, payload)} />}
    {macroPrompt && <MacroPromptModal
      key={macroPrompt.id}
      request={macroPrompt.request}
      characters={room.characters}
      onSubmit={(value) => settleMacroPrompt({ value })}
      onCancel={() => macroPrompt.request.kind === 'confirm' ? settleMacroPrompt({ value: false }) : settleMacroPrompt({ cancelled: true })}
    />}
    <DiceThrowLayer queue={throwQueue} activeModal={modal ?? (openPanels.includes('character') ? 'character' : null)} onDone={() => setThrowQueue((current) => current.slice(1))} />
    <div className="toast-stack">{toasts.map((toast) => <div key={toast.id} className={'toast toast-' + (toast.kind || 'info')}>{toast.kind === 'error' ? <AlertCircle size={17} /> : toast.kind === 'success' ? <Check size={17} /> : <Dices size={17} />}<span>{toast.text}</span><button onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}><X size={13} /></button></div>)}</div>
  </div>;
}
