import { useState, type DragEvent } from 'react';
import { Check, ChevronRight, FolderPlus, UserPlus, X } from 'lucide-react';
import type { Character, RoomState } from '../types';
import { dragMimeForKind, folderIdByItemId, groupByFolders, unfiledFolder, UNFILED_FOLDER_ID, type FolderActions } from '../folders';
import { useCollapsedFolders } from '../useCollapsedFolders';
import { getCharacterResources, shortResourceLabel } from '../characterResources';
import FolderSection from './FolderSection';
import FolderAssignMenu from './FolderAssignMenu';

interface CharactersPanelProps {
  room: RoomState;
  onOpenCharacter: (id: string) => void;
  onCreateCharacter: () => void;
  /** Actions MJ sur les dossiers de personnages (absent = lecture seule). */
  folderActions?: FolderActions;
}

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

/**
 * Panel Personnages : liste des aventuriers de la campagne, rangés par dossiers
 * pliables (gérés par le MJ, visibles par tous). Sans dossier, la liste simple
 * historique s'affiche ; l'état plié de chaque dossier est local à ce client.
 */
export default function CharactersPanel({ room, onOpenCharacter, onCreateCharacter, folderActions }: CharactersPanelProps) {
  const canManageFolders = room.isGm && Boolean(folderActions);
  const characters = room.characters ?? [];
  const folders = room.characterFolders ?? [];
  const { groups, unfiled } = groupByFolders(characters, folders);
  const folderOf = folderIdByItemId(folders);
  const { collapsedIds, toggle } = useCollapsedFolders(room.id, 'characters');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  // Drag'n'drop de rangement (MJ) : identifiant de l'élément en cours de drag.
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragMime = dragMimeForKind('characters');

  const submitCreateFolder = async () => {
    const name = folderName.trim();
    if (!name || !folderActions) return;
    try {
      await folderActions.onCreate(name);
      setFolderName('');
      setCreatingFolder(false);
    } catch {
      /* le parent notifie l'erreur ; la saisie reste ouverte */
    }
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, character: Character) => {
    if (!canManageFolders) return;
    event.dataTransfer.setData(dragMime, character.id);
    event.dataTransfer.effectAllowed = 'move';
    setDraggingId(character.id);
  };

  const renderCharacter = (character: Character) => <div
    className={'character-row-item' + (draggingId === character.id ? ' dragging' : '')}
    data-item-id={character.id}
    draggable={canManageFolders}
    onDragStart={(event) => handleDragStart(event, character)}
    onDragEnd={() => setDraggingId(null)}
  >
    <CharacterRow character={character} onOpen={() => onOpenCharacter(character.id)} />
    {canManageFolders && folders.length > 0 && <FolderAssignMenu
      folders={folders}
      currentFolderId={folderOf.get(character.id) ?? null}
      itemLabel={character.name}
      onAssign={(folderId) => { void folderActions?.onAssign(character.id, folderId); }}
    />}
  </div>;

  /** Dépôt sur un dossier : range l'élément ; sur « Sans dossier » : le retire. */
  const dropProps = (folderId: string | null) => canManageFolders && folderActions ? {
    dragMimeType: dragMime,
    dragActive: draggingId !== null,
    onDropItem: (itemId: string) => { void folderActions.onAssign(itemId, folderId); },
  } : {};

  return <div className="right-panel-scroll">
    <section className="panel-section adventurers-section">
      <div className="panel-heading"><span>LES AVENTURIERS <b>{characters.length}</b></span>
        <span className="panel-heading-actions">
          {canManageFolders && <button className="icon-button tiny" title="Nouveau dossier" aria-label="Nouveau dossier de personnages"
            onClick={() => { setFolderName(''); setCreatingFolder((value) => !value); }}><FolderPlus size={14} /></button>}
          <button className="icon-button tiny" title="Nouveau personnage" aria-label="Nouveau personnage" onClick={onCreateCharacter}><UserPlus size={14} /></button>
        </span>
      </div>
      {creatingFolder && <div className="folder-create-form">
        <input value={folderName} autoFocus maxLength={60} placeholder="Nom du dossier…" aria-label="Nom du nouveau dossier de personnages"
          onChange={(event) => setFolderName(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void submitCreateFolder(); } if (event.key === 'Escape') setCreatingFolder(false); }} />
        <button type="button" className="icon-button tiny" title="Créer le dossier" aria-label="Créer le dossier de personnages" onClick={() => void submitCreateFolder()}><Check size={14} /></button>
        <button type="button" className="icon-button tiny" title="Annuler" aria-label="Annuler la création du dossier" onClick={() => setCreatingFolder(false)}><X size={14} /></button>
      </div>}
      {folders.length === 0 ? (
        <div className="character-list">{characters.map((character) => <div key={character.id}>{renderCharacter(character)}</div>)}</div>
      ) : (
        <div className="character-list">
          {groups.map(({ folder, items }) => <FolderSection
            key={folder.id}
            folder={folder}
            items={items}
            itemKey={(character) => character.id}
            collapsed={collapsedIds.includes(folder.id)}
            onToggle={() => toggle(folder.id)}
            renderItem={renderCharacter}
            isGm={canManageFolders}
            onRename={folderActions ? (name) => folderActions.onRename(folder.id, name) : undefined}
            onDelete={folderActions ? () => { void folderActions.onDelete(folder.id); } : undefined}
            emptyLabel="Dossier vide : rangez des personnages ici."
            {...dropProps(folder.id)}
          />)}
          {unfiled.length > 0 && <FolderSection
            folder={unfiledFolder()}
            items={unfiled}
            itemKey={(character) => character.id}
            collapsed={collapsedIds.includes(UNFILED_FOLDER_ID)}
            onToggle={() => toggle(UNFILED_FOLDER_ID)}
            renderItem={renderCharacter}
            {...dropProps(null)}
          />}
        </div>
      )}
      {characters.length === 0 && <p className="empty-copy">Aucun personnage dans cette campagne.</p>}
    </section>
  </div>;
}
