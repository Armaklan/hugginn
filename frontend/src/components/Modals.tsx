import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Dices, ExternalLink, Image, Link, Pencil, Plus, Upload, UserPlus, X } from 'lucide-react';
import type { BoardElement, Character, RoomState, User } from '../types';
import { getMinimumElementSize } from '../elementInteractions';
import { ModalShell } from './ModalShell';
import DynamicCharacterModal from './DynamicCharacterModal';
import CharacterOwnerSelect from './CharacterOwnerSelect';
import CharacterPopoutLink from './CharacterPopoutLink';
import type { CharacterSheetMode, CharacterSheetSharedProps } from './characterSheetShared';

export { ModalShell } from './ModalShell';

export interface LibraryAsset { id: string; name: string; src: string; kind: 'image' | 'token'; label?: string; color?: string }

export const libraryAssets: LibraryAsset[] = [
  { id: 'chest', name: 'Coffre ancien', src: '/assets/chest.svg', kind: 'image', label: 'Coffre ancien' },
  { id: 'lyra', name: 'Lyra', src: '/avatars/lyra.svg', kind: 'token', label: 'Lyra', color: '#d7b46a' },
  { id: 'kael', name: 'Kael', src: '/avatars/kael.svg', kind: 'token', label: 'Kael', color: '#7f9fb2' },
  { id: 'brom', name: 'Brom', src: '/avatars/brom.svg', kind: 'token', label: 'Brom', color: '#a47d62' },
  { id: 'nyx', name: 'Nyx', src: '/avatars/nyx.svg', kind: 'token', label: 'Nyx', color: '#9b87b8' },
  { id: 'gardien', name: 'Gardien', src: '/avatars/gardien.svg', kind: 'token', label: 'Gardien', color: '#a65f58' },
  { id: 'map', name: 'Carte d’Aldor', src: '/map-crypt.svg', kind: 'image', label: 'Carte d’Aldor' },
];

// ModalShell est partagé dans ./ModalShell pour éviter les imports circulaires.

export function InviteModal({ room, onClose, onNotify }: { room: RoomState; onClose: () => void; onNotify: (text: string) => void }) {
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/campaign/${encodeURIComponent(room.id)}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); } catch { const input = document.createElement('textarea'); input.value = link; document.body.appendChild(input); input.select(); document.execCommand('copy'); input.remove(); }
    setCopied(true); onNotify('Lien d’invitation copié.'); window.setTimeout(() => setCopied(false), 1800);
  };
  return <ModalShell title="Réunir la compagnie" eyebrow="INVITER À LA TABLE" onClose={onClose}><div className="invite-modal-body"><div className="invite-illustration"><UserPlus size={30} /><span className="invite-spark spark-one">✦</span><span className="invite-spark spark-two">✧</span></div><p>Partagez ce lien avec vos joueurs. Après connexion avec le compte qui leur a été associé à cette campagne, ils rejoindront <strong>{room.scene}</strong> et verront chaque modification en temps réel.</p><label className="field-label">LIEN FIXE DE LA CAMPAGNE</label><div className="copy-field"><Link size={16} /><input readOnly value={link} onFocus={(event) => event.target.select()} /><button onClick={copy}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Copié' : 'Copier'}</button></div><div className="room-code-row"><span>Code de la salle</span><code>{room.id}</code></div><div className="api-invite-note"><span>UNE API POUR VOS PROPRES OUTILS</span><p>Les éléments et les jets sont aussi accessibles via l’API REST.</p><a href="/api/docs" target="_blank" rel="noreferrer">Voir la documentation <ExternalLink size={13} /></a></div></div><footer className="modal-footer"><span><i className="status-dot online" /> Salle active et sauvegardée</span><button className="primary-button" onClick={onClose}>Retour à la table</button></footer></ModalShell>;
}

export function LibraryModal({ onClose, onAddAsset, onUploadFiles, onNotify }: { onClose: () => void; onAddAsset: (asset: LibraryAsset) => void; onUploadFiles: (files: File[]) => void; onNotify: (text: string) => void }) {
  const [url, setUrl] = useState('');
  const [filter, setFilter] = useState('Tous');
  const submitUrl = (event: FormEvent) => { event.preventDefault(); if (!url.trim()) return; onAddAsset({ id: `url-${Date.now()}`, name: 'Image liée', src: url.trim(), kind: 'image', label: 'Image liée' }); setUrl(''); };
  const visible = filter === 'Tous' ? libraryAssets : libraryAssets.filter((asset) => asset.kind === filter.toLowerCase());
  return <ModalShell title="La bibliothèque" eyebrow="DONNER VIE À VOTRE MONDE" onClose={onClose} wide><div className="library-toolbar"><div className="library-filters">{['Tous', 'Image', 'Token'].map((item) => <button key={item} className={filter === item ? 'active' : ''} onClick={() => setFilter(item)}>{item === 'Tous' ? 'Tous les éléments' : item === 'Image' ? 'Images' : 'Jetons'}</button>)}</div><label className="upload-button"><Upload size={15} />Importer une image<input type="file" accept="image/*" multiple hidden onChange={(event) => { const files = Array.from(event.target.files || []); if (files.length) onUploadFiles(files); event.target.value = ''; }} /></label></div><div className="library-grid">{visible.map((asset) => <button key={asset.id} className="library-card" draggable onDragStart={(event) => { event.dataTransfer.setData('application/x-hugginn-asset', JSON.stringify(asset)); event.dataTransfer.effectAllowed = 'copy'; }} onClick={() => onAddAsset(asset)}><div className={`library-card-image ${asset.kind}`}><img src={asset.src} alt={asset.name} /></div><div><strong>{asset.name}</strong><span>{asset.kind === 'token' ? 'Jeton de personnage' : 'Image de table'}</span></div><span className="library-add"><Plus size={15} /></span></button>)}</div><form className="library-url-form" onSubmit={submitUrl}><Image size={17} /><input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="Ou collez l’URL d’une image (https://…)" type="url" /><button type="submit" className="secondary-button">Ajouter par URL</button></form><p className="library-tip">Astuce : vous pouvez aussi glisser-déposer une image depuis votre ordinateur directement sur le board.</p></ModalShell>;
}

interface CharacterModalProps {
  character: Character;
  onClose: () => void;
  onSave: (patch: Partial<Character>) => void | Promise<void>;
  onRoll: (formula: string) => void;
  canEdit?: boolean;
  canAssign?: boolean;
  assignableUsers?: User[];
  assignableUsersLoading?: boolean;
  onAssignOwner?: (ownerId: string | null) => Promise<void>;
  roomId?: string;
  onPopoutError?: () => void;
}

export function CharacterModal(props: CharacterModalProps) {
  const { character } = props;
  const [mode, setMode] = useState<CharacterSheetMode>('read');
  const canEdit = props.canEdit === true;
  useEffect(() => setMode('read'), [character.id]);
  useEffect(() => { if (!canEdit) setMode('read'); }, [canEdit]);
  const shared: CharacterSheetSharedProps = {
    ...props,
    canEdit,
    mode,
    onStartEdit: () => setMode('edit'),
    onExitEdit: () => setMode('read'),
  };
  if (character.sheet && character.values) {
    return <DynamicCharacterModal {...shared} sheet={character.sheet} initialValues={character.values} />;
  }
  return <LegacyCharacterModal {...shared} />;
}

function LegacyCharacterModal({
  character, onClose, onSave, onRoll, canEdit, mode, onStartEdit, onExitEdit,
  canAssign, assignableUsers = [], assignableUsersLoading = false, onAssignOwner,
  roomId, onPopoutError,
}: CharacterSheetSharedProps) {
  const [draft, setDraft] = useState(character);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setDraft(character), [character]);
  const readOnly = mode === 'read';

  const stepHp = async (delta: number) => {
    if (mode !== 'read' || !canEdit || saving) return;
    const next = Math.min(draft.maxHp, Math.max(0, draft.hp + delta));
    if (next === draft.hp) return;
    const previous = draft.hp;
    setSaving(true);
    setError('');
    setDraft((current) => ({ ...current, hp: next }));
    try { await onSave({ hp: next }); }
    catch (cause) {
      setDraft((current) => ({ ...current, hp: previous }));
      setError(cause instanceof Error ? cause.message : 'Modification impossible.');
    } finally { setSaving(false); }
  };

  const save = async () => {
    if (saving || mode !== 'edit' || !canEdit) return;
    setSaving(true);
    setError('');
    try {
      await onSave({ hp: Number(draft.hp), maxHp: Number(draft.maxHp), status: draft.status, stats: draft.stats });
      onExitEdit();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Enregistrement impossible.');
    } finally { setSaving(false); }
  };

  const cancelEdit = () => {
    setDraft(character);
    setError('');
    onExitEdit();
  };

  return <ModalShell title={draft.name} eyebrow={`NIVEAU ${draft.level} · ${draft.class.toUpperCase()}`} onClose={saving ? () => undefined : onClose} wide
    headerActions={roomId && mode === 'read' && !saving ? <CharacterPopoutLink roomId={roomId} characterId={character.id} onOpenError={onPopoutError} /> : undefined}>
    <div className="character-sheet">
      <div className="sheet-hero">
        <img src={draft.avatar} alt={draft.name} />
        <div><span className="eyebrow">FEUILLE DE PERSONNAGE</span><h3>{draft.name}</h3><p>{draft.class} · Joué par {draft.player}</p><div className="sheet-tags"><span>Niveau {draft.level}</span><span>{draft.status}</span><span className="character-mode-badge">{mode === 'edit' ? 'Édition' : canEdit ? 'Lecture' : 'Lecture seule'}</span></div></div>
        <button className="secondary-button" onClick={() => onRoll('1d20 + 5')}><Dices size={15} />Jet de sauvegarde</button>
      </div>
      {canAssign && onAssignOwner && <CharacterOwnerSelect character={character} users={assignableUsers} loading={assignableUsersLoading} onAssign={onAssignOwner} />}
      <div className="sheet-content">
        <div className="sheet-vitals">
          <div><label className="field-label">POINTS DE VIE</label>
            {readOnly ? <div className="hp-edit">
              {canEdit && <button type="button" className="resource-step-button" aria-label="Points de vie moins 1" disabled={saving || draft.hp <= 0} onClick={() => void stepHp(-1)}>−</button>}
              <output className="dynamic-resource-value" aria-label="Points de vie actuels">{draft.hp} <span>/ {draft.maxHp}</span></output>
              {canEdit && <button type="button" className="resource-step-button" aria-label="Points de vie plus 1" disabled={saving || draft.hp >= draft.maxHp} onClick={() => void stepHp(1)}>+</button>}
            </div> : <div className="hp-edit"><input type="number" min="0" disabled={saving} value={draft.hp} onChange={(event) => setDraft({ ...draft, hp: Number(event.target.value) })} /><span>/</span><input type="number" min="1" disabled={saving} value={draft.maxHp} onChange={(event) => setDraft({ ...draft, maxHp: Number(event.target.value) })} /></div>}
            <div className="sheet-hp-track"><span style={{ width: `${Math.max(0, Math.min(100, draft.hp / Math.max(1, draft.maxHp) * 100))}%`, background: draft.color }} /></div>
          </div>
          <label className="sheet-status-field"><span className="field-label">ÉTAT</span><input disabled={readOnly || saving} value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} /></label>
        </div>
        <div className="stats-grid">{Object.entries(draft.stats).map(([stat, value]) => <label key={stat}><span>{stat}</span><input type="number" disabled={readOnly || saving} value={value} onChange={(event) => setDraft({ ...draft, stats: { ...draft.stats, [stat]: Number(event.target.value) } })} /><small>{Math.floor((value - 10) / 2) >= 0 ? '+' : ''}{Math.floor((value - 10) / 2)}</small></label>)}</div>
        {error && <p className="dynamic-sheet-error" role="alert">{error}</p>}
        <div className="sheet-note"><span>{mode === 'edit' ? 'MODE ÉDITION' : 'MODE LECTURE'}</span><p>{mode === 'edit' ? 'Enregistrez pour confirmer les modifications, ou annulez pour restaurer les valeurs affichées.' : canEdit ? 'Les PV peuvent être modifiés avec les boutons − / +. Les autres champs se modifient en mode édition.' : 'Vous n’êtes pas associé à ce personnage : aucune modification n’est autorisée.'}</p></div>
      </div>
    </div>
    <footer className="modal-footer">
      {mode === 'edit' ? <>
        <button type="button" className="text-button" disabled={saving} onClick={cancelEdit}>Annuler</button>
        <button type="button" className="primary-button" disabled={saving} onClick={save}><Check size={15} />{saving ? 'Enregistrement…' : 'Enregistrer les modifications'}</button>
      </> : <>
        <span className="character-mode-hint">{canEdit ? 'PV : − / +' : 'Lecture seule'}</span>
        <button type="button" className="text-button" onClick={onClose}>Fermer</button>
        {canEdit && <button type="button" className="primary-button" disabled={saving} onClick={onStartEdit}><Pencil size={14} />Modifier la fiche</button>}
      </>}
    </footer>
  </ModalShell>;
}

export function ElementModal({ element, onClose, onSave }: { element: BoardElement; onClose: () => void; onSave: (patch: Partial<BoardElement>) => void | Promise<void> }) {
  const data = element.data as Record<string, any>;
  const [text, setText] = useState(String(data.text || data.label || ''));
  const [label, setLabel] = useState(String(data.label || ''));
  const [color, setColor] = useState(String(data.color || '#d7b46a'));
  const [image, setImage] = useState(String(data.image || ''));
  const [x, setX] = useState(element.x);
  const [y, setY] = useState(element.y);
  const [width, setWidth] = useState(element.width);
  const [height, setHeight] = useState(element.height);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const minimum = getMinimumElementSize(element);
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError('');
    const nextX = Number(x) || 0;
    const nextY = Number(y) || 0;
    const nextWidth = Math.max(minimum.width, Number(width) || minimum.width);
    const nextHeight = Math.max(minimum.height, Number(height) || minimum.height);
    const nextData: BoardElement['data'] = { ...element.data, ...(element.type === 'note' || element.type === 'text' ? { text } : { label }), color, ...(element.type === 'image' || element.type === 'token' ? { image } : {}) };
    if (element.type === 'draw' && element.data.points) {
      const scaleX = nextWidth / Math.max(1, element.width);
      const scaleY = nextHeight / Math.max(1, element.height);
      nextData.points = element.data.points.map(([px, py]) => [nextX + (px - element.x) * scaleX, nextY + (py - element.y) * scaleY] as [number, number]);
    }
    try {
      await onSave({ x: nextX, y: nextY, width: nextWidth, height: nextHeight, data: nextData });
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Enregistrement impossible. Réessayez.');
    } finally {
      setSaving(false);
    }
  };
  return <ModalShell title={element.type === 'note' ? 'Modifier le post-it' : 'Modifier l’élément'} eyebrow={element.type.toUpperCase()} onClose={saving ? () => undefined : onClose}>
    <div className="element-edit-body">
      {(element.type === 'note' || element.type === 'text') ? <label><span className="field-label">CONTENU</span><textarea aria-label={element.type === 'note' ? 'Contenu du post-it' : 'Contenu de l’élément'} rows={5} value={text} disabled={saving} onChange={(event) => setText(event.target.value)} /></label> : <label><span className="field-label">LIBELLÉ</span><input value={label} disabled={saving} onChange={(event) => setLabel(event.target.value)} /></label>}
      {(element.type === 'image' || element.type === 'token') && <label><span className="field-label">IMAGE / URL</span><input value={image} disabled={saving} onChange={(event) => setImage(event.target.value)} /></label>}
      <label><span className="field-label">COULEUR</span><div className="color-edit"><input type="color" value={color} disabled={saving} onChange={(event) => setColor(event.target.value)} /><input value={color} disabled={saving} onChange={(event) => setColor(event.target.value)} /></div></label>
      <div className="element-dimensions">
        <label><span className="field-label">POSITION X</span><input type="number" value={x} disabled={saving} onChange={(event) => setX(Number(event.target.value))} /></label>
        <label><span className="field-label">POSITION Y</span><input type="number" value={y} disabled={saving} onChange={(event) => setY(Number(event.target.value))} /></label>
        <label><span className="field-label">LARGEUR</span><input type="number" min={minimum.width} value={width} disabled={saving} onChange={(event) => setWidth(Number(event.target.value))} /></label>
        <label><span className="field-label">HAUTEUR</span><input type="number" min={minimum.height} value={height} disabled={saving} onChange={(event) => setHeight(Number(event.target.value))} /></label>
      </div>
      <p className="element-resize-tip">Vous pouvez aussi utiliser les huit poignées directement sur l’élément sélectionné.</p>
      {saveError && <p className="element-save-error" role="alert">{saveError}</p>}
    </div>
    <footer className="modal-footer"><button type="button" className="text-button" disabled={saving} onClick={onClose}>Annuler</button><button type="button" className="primary-button" disabled={saving} onClick={save}><Check size={15} />{saving ? 'Enregistrement…' : 'Enregistrer'}</button></footer>
  </ModalShell>;
}
