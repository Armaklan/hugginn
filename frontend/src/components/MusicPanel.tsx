import { useRef, useState, type DragEvent } from 'react';
import { Check, FileAudio, FolderPlus, ListMusic, Loader2, Music, Pencil, Play, Square, Trash2, Upload, Volume2, VolumeX, X } from 'lucide-react';
import type { MusicTrack, RoomState, User } from '../types';
import { defaultTrackName, formatTrackSize, isAudioFile, MUSIC_MAX_FILE_SIZE } from '../musicUtils';
import { dragMimeForKind, folderIdByItemId, groupByFolders, unfiledFolder, UNFILED_FOLDER_ID, type FolderActions } from '../folders';
import { useCollapsedFolders } from '../useCollapsedFolders';
import FolderSection from './FolderSection';
import FolderAssignMenu from './FolderAssignMenu';

interface PendingFile {
  id: string;
  file: File;
  name: string;
}

interface MusicPanelProps {
  room: RoomState;
  user: User;
  /** Volume local de ce client (0..1), persisté par le parent. */
  volume: number;
  onVolumeChange: (volume: number) => void;
  /** Lecture bloquée par le navigateur (autoplay) : un geste utilisateur est requis. */
  audioBlocked: boolean;
  onEnableAudio: () => void;
  onUpload: (files: { file: File; name: string }[]) => Promise<void>;
  onPlay: (trackId: string) => void;
  onStop: () => void;
  onRename: (trackId: string, name: string) => Promise<void>;
  onDelete: (trackId: string) => void;
  onNotify?: (message: string) => void;
  /** Actions MJ sur les dossiers de musiques (absent = lecture seule). */
  folderActions?: FolderActions;
}

const makePendingId = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

export default function MusicPanel({ room, user, volume, onVolumeChange, audioBlocked, onEnableAudio, onUpload, onPlay, onStop, onRename, onDelete, onNotify, folderActions }: MusicPanelProps) {
  const isAdmin = room.isGm;
  const canManageFolders = isAdmin && Boolean(folderActions);
  const tracks = room.musicTracks ?? [];
  const folders = room.musicFolders ?? [];
  const { groups, unfiled } = groupByFolders(tracks, folders);
  const folderOf = folderIdByItemId(folders);
  const { collapsedIds, toggle } = useCollapsedFolders(room.id, 'music');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  // Drag'n'drop de rangement (MJ) : identifiant de la piste en cours de drag.
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragMime = dragMimeForKind('music');
  const playback = room.musicPlayback ?? { trackId: null, playing: false, startedAt: null, startedBy: null };
  const currentTrack = playback.playing ? tracks.find((track) => track.id === playback.trackId) ?? null : null;
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const addFiles = (files: File[]) => {
    const accepted: PendingFile[] = [];
    for (const file of files) {
      if (!isAudioFile(file)) { onNotify?.(`${file.name} : format audio attendu (MP3, OGG, WAV…).`); continue; }
      if (file.size > MUSIC_MAX_FILE_SIZE) { onNotify?.(`${file.name} dépasse la limite de 10 Mo.`); continue; }
      accepted.push({ id: makePendingId(), file, name: defaultTrackName(file.name) });
    }
    if (accepted.length) setPending((current) => [...current, ...accepted]);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (!isAdmin || uploading) return;
    addFiles(Array.from(event.dataTransfer.files));
  };

  const submitUpload = async () => {
    if (!pending.length || uploading) return;
    setUploading(true);
    try {
      await onUpload(pending.map(({ file, name }) => ({ file, name: name.trim() || defaultTrackName(file.name) })));
      setPending([]);
    } finally {
      setUploading(false);
    }
  };

  const startRename = (track: MusicTrack) => { setRenamingId(track.id); setRenameValue(track.name); };
  const submitRename = async () => {
    if (!renamingId) return;
    const name = renameValue.trim();
    if (!name) { onNotify?.('Le nom de la musique est requis.'); return; }
    try {
      await onRename(renamingId, name);
      setRenamingId(null);
    } catch { /* le parent notifie l'erreur ; la saisie reste ouverte */ }
  };

  const submitCreateFolder = async () => {
    const name = folderName.trim();
    if (!name || !folderActions) return;
    try {
      await folderActions.onCreate(name);
      setFolderName('');
      setCreatingFolder(false);
    } catch { /* le parent notifie l'erreur ; la saisie reste ouverte */ }
  };

  /** Ligne de piste de la bibliothèque (renommage inline compris). */
  const renderTrack = (track: MusicTrack) => {
    const isCurrent = playback.playing && playback.trackId === track.id;
    const renaming = renamingId === track.id;
    return <div className={'music-track-row' + (isCurrent ? ' playing' : '') + (draggingId === track.id ? ' dragging' : '')}
      data-item-id={track.id}
      // Pas de drag pendant le renommage : préserver la sélection de texte dans la saisie.
      draggable={canManageFolders && !renaming}
      onDragStart={(event) => {
        if (!canManageFolders || renaming) return;
        event.dataTransfer.setData(dragMime, track.id);
        event.dataTransfer.effectAllowed = 'move';
        setDraggingId(track.id);
      }}
      onDragEnd={() => setDraggingId(null)}
    >
      {renaming ? <div className="music-rename-form">
        <input value={renameValue} autoFocus aria-label="Nouveau nom de la musique" maxLength={120}
          onChange={(event) => setRenameValue(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void submitRename(); } if (event.key === 'Escape') setRenamingId(null); }} />
        <button type="button" className="icon-button tiny" title="Valider le nom" aria-label="Valider le nom" onClick={() => void submitRename()}><Check size={14} /></button>
        <button type="button" className="icon-button tiny" title="Annuler" aria-label="Annuler le renommage" onClick={() => setRenamingId(null)}><X size={14} /></button>
      </div> : <>
        <FileAudio size={15} className="music-track-icon" />
        <div className="music-track-main">
          <strong>{track.name}</strong>
          <span>{[formatTrackSize(track.size), track.addedBy].filter(Boolean).join(' · ')}</span>
        </div>
        {isCurrent && <span className="music-playing-badge">En cours</span>}
        {isAdmin && <div className="music-track-actions">
          <button type="button" className="icon-button tiny" title={isCurrent ? 'Arrêter la diffusion' : 'Diffuser cette musique pour tout le monde'}
            aria-label={isCurrent ? `Arrêter ${track.name}` : `Diffuser ${track.name}`}
            onClick={() => (isCurrent ? onStop() : onPlay(track.id))}>
            {isCurrent ? <Square size={13} /> : <Play size={13} />}
          </button>
          {canManageFolders && folders.length > 0 && <FolderAssignMenu
            folders={folders}
            currentFolderId={folderOf.get(track.id) ?? null}
            itemLabel={track.name}
            onAssign={(folderId) => { void folderActions?.onAssign(track.id, folderId); }}
          />}
          <button type="button" className="icon-button tiny" title="Renommer" aria-label={`Renommer ${track.name}`} onClick={() => startRename(track)}><Pencil size={13} /></button>
          <button type="button" className="icon-button tiny" title="Supprimer" aria-label={`Supprimer ${track.name}`}
            onClick={() => { if (window.confirm(`Supprimer « ${track.name} » de la bibliothèque ?`)) onDelete(track.id); }}>
            <Trash2 size={13} />
          </button>
        </div>}
      </>}
    </div>;
  };

  /** Dépôt sur un dossier : range la piste ; sur « Sans dossier » : la retire. */
  const dropProps = (folderId: string | null) => canManageFolders && folderActions ? {
    dragMimeType: dragMime,
    dragActive: draggingId !== null,
    onDropItem: (itemId: string) => { void folderActions.onAssign(itemId, folderId); },
  } : {};

  return <div className="right-panel-scroll music-panel">
    <section className="panel-section">
      <div className="panel-heading"><span><Volume2 size={14} /> VOLUME SONORE</span><span className="music-volume-value">{Math.round(volume * 100)} %</span></div>
      <div className="music-volume-row">
        <button type="button" className="icon-button tiny" title={volume > 0 ? 'Couper le son' : 'Rétablir le son'} aria-label={volume > 0 ? 'Couper le son' : 'Rétablir le son'}
          onClick={() => onVolumeChange(volume > 0 ? 0 : 0.7)}>
          {volume > 0 ? <Volume2 size={15} /> : <VolumeX size={15} />}
        </button>
        <input type="range" min={0} max={100} value={Math.round(volume * 100)} aria-label="Volume de la musique"
          onChange={(event) => onVolumeChange(Number(event.target.value) / 100)} />
      </div>
      <p className="music-hint">Ce réglage ne vous concerne que vous.</p>
      {audioBlocked && <button type="button" className="primary-button music-enable-audio" onClick={onEnableAudio}>
        <Volume2 size={14} /> Activer le son — le navigateur bloque la lecture automatique
      </button>}
    </section>

    <section className="panel-section">
      <div className="panel-heading"><span><ListMusic size={14} /> LECTURE EN COURS</span></div>
      {currentTrack ? <div className="music-now-playing">
        <FileAudio size={16} />
        <div><strong>{currentTrack.name}</strong><span>Diffusée par {playback.startedBy || 'le MJ'} pour toute la table</span></div>
        {isAdmin && <button type="button" className="icon-button tiny" title="Arrêter la musique pour tout le monde" aria-label="Arrêter la musique" onClick={onStop}><Square size={13} /></button>}
      </div> : <p className="empty-copy">Aucune musique diffusée pour le moment.</p>}
    </section>

    <section className="panel-section">
      <div className="panel-heading"><span><Music size={14} /> BIBLIOTHÈQUE <b>{tracks.length}</b></span>
        {canManageFolders && <button type="button" className="icon-button tiny" title="Nouveau dossier" aria-label="Nouveau dossier de musiques"
          onClick={() => { setFolderName(''); setCreatingFolder((value) => !value); }}><FolderPlus size={14} /></button>}
      </div>
      {creatingFolder && <div className="folder-create-form">
        <input value={folderName} autoFocus maxLength={60} placeholder="Nom du dossier…" aria-label="Nom du nouveau dossier de musiques"
          onChange={(event) => setFolderName(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void submitCreateFolder(); } if (event.key === 'Escape') setCreatingFolder(false); }} />
        <button type="button" className="icon-button tiny" title="Créer le dossier" aria-label="Créer le dossier de musiques" onClick={() => void submitCreateFolder()}><Check size={14} /></button>
        <button type="button" className="icon-button tiny" title="Annuler" aria-label="Annuler la création du dossier" onClick={() => setCreatingFolder(false)}><X size={14} /></button>
      </div>}
      {folders.length === 0 ? (
        <div className="music-track-list">
          {tracks.map((track) => <div key={track.id}>{renderTrack(track)}</div>)}
          {tracks.length === 0 && <p className="empty-copy">Aucune musique dans la bibliothèque.{isAdmin ? ' Ajoutez-en une ci-dessous.' : ''}</p>}
        </div>
      ) : (
        <div className="music-track-list">
          {groups.map(({ folder, items }) => <FolderSection
            key={folder.id}
            folder={folder}
            items={items}
            itemKey={(track) => track.id}
            collapsed={collapsedIds.includes(folder.id)}
            onToggle={() => toggle(folder.id)}
            renderItem={renderTrack}
            isGm={canManageFolders}
            onRename={folderActions ? (name) => folderActions.onRename(folder.id, name) : undefined}
            onDelete={folderActions ? () => { void folderActions.onDelete(folder.id); } : undefined}
            emptyLabel="Dossier vide : rangez des musiques ici."
            {...dropProps(folder.id)}
          />)}
          {unfiled.length > 0 && <FolderSection
            folder={unfiledFolder()}
            items={unfiled}
            itemKey={(track) => track.id}
            collapsed={collapsedIds.includes(UNFILED_FOLDER_ID)}
            onToggle={() => toggle(UNFILED_FOLDER_ID)}
            renderItem={renderTrack}
            {...dropProps(null)}
          />}
          {tracks.length === 0 && <p className="empty-copy">Aucune musique dans la bibliothèque.{isAdmin ? ' Ajoutez-en une ci-dessous.' : ''}</p>}
        </div>
      )}
    </section>

    {isAdmin && <section className="panel-section">
      <div className="panel-heading"><span><Upload size={14} /> AJOUTER UNE MUSIQUE</span></div>
      <div
        className={'music-dropzone' + (dragOver ? ' drag-over' : '')}
        onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <p>Glissez-déposez vos fichiers audio ici</p>
        <button type="button" className="primary-button" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
          <Upload size={14} /> Parcourir…
        </button>
        <input ref={fileInputRef} type="file" accept="audio/*" multiple hidden aria-label="Choisir des fichiers audio"
          onChange={(event) => { addFiles(Array.from(event.target.files || [])); event.target.value = ''; }} />
      </div>
      {pending.length > 0 && <div className="music-pending-list">
        {pending.map((entry) => <div className="music-pending-row" key={entry.id}>
          <FileAudio size={14} />
          <input value={entry.name} maxLength={120} aria-label={`Nom de la piste ${entry.file.name}`}
            onChange={(event) => setPending((current) => current.map((item) => item.id === entry.id ? { ...item, name: event.target.value } : item))} />
          <button type="button" className="icon-button tiny" title="Retirer de la liste" aria-label={`Retirer ${entry.file.name}`}
            onClick={() => setPending((current) => current.filter((item) => item.id !== entry.id))}><X size={13} /></button>
        </div>)}
        <p className="music-hint">Le nom affiché peut différer du nom du fichier.</p>
        <button type="button" className="primary-button music-upload-button" onClick={() => void submitUpload()} disabled={uploading}>
          {uploading ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
          {uploading ? 'Envoi en cours…' : `Ajouter ${pending.length > 1 ? `${pending.length} musiques` : 'cette musique'}`}
        </button>
      </div>}
    </section>}
  </div>;
}
