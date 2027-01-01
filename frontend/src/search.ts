import type { RoomState } from './types';
import type { PanelId } from './panelLayout';
import { visiblePanelShortcuts } from './panelShortcuts';
import { formatTrackSize } from './musicUtils';

export type SearchResultKind = 'character' | 'element' | 'scene' | 'journal' | 'panel' | 'music';
export type SearchResultAction = 'open' | 'activate' | 'toggle' | 'play' | 'stop';

export interface SearchResult {
  id: string;
  kind: SearchResultKind;
  /** Action portée par la ligne ; les anciennes lignes sans action ouvrent l'élément. */
  action?: SearchResultAction;
  title: string;
  subtitle: string;
  avatar?: string;
  panelId?: PanelId;
  disabled?: boolean;
}

export type SearchCommand = {
  kind: 'msg' | 'roll';
  value: string;
  valid: boolean;
};

const normalize = (value: unknown) => String(value ?? '').toLocaleLowerCase('fr-FR').trim();
const matches = (value: unknown, query: string) => normalize(value).includes(query);

/** Reconnaît /msg, /m, /roll et /r comme commandes, sans confondre /msgfoo avec /msg. */
export function parseSearchCommand(query: string): SearchCommand | null {
  const match = query.trimStart().match(/^\/(msg|m|roll|r)(?=$|\s)([\s\S]*)$/i);
  if (!match) return null;
  const value = match[2].trim();
  const raw = match[1].toLowerCase();
  const kind = raw === 'msg' || raw === 'm' ? 'msg' : 'roll';
  return { kind, value, valid: value.length > 0 };
}

/**
 * Construit les résultats sans dépendre de React. Les panels ont une action
 * de bascule et les scènes deux lignes pour expliciter leurs actions au clavier.
 */
export function buildSearchResults(room: RoomState, query: string, isAdmin = false, openPanels: PanelId[] = []): SearchResult[] {
  const normalized = normalize(query);
  if (!normalized || parseSearchCommand(query)) return [];

  const results: SearchResult[] = [];
  // Les panels réservés au MJ (Macro) n'apparaissent que dans sa recherche.
  for (const entry of visiblePanelShortcuts(isAdmin)) {
    if (!matches(`panel panneau ${entry.label} ${entry.panel} ${entry.key}`, normalized)) continue;
    results.push({
      id: entry.panel,
      kind: 'panel',
      panelId: entry.panel,
      action: 'toggle',
      title: entry.label,
      subtitle: `${openPanels.includes(entry.panel) ? 'Fermer' : 'Ouvrir'} le panel · ${entry.key}`,
    });
  }

  for (const character of room.characters ?? []) {
    if (!matches(`${character.name} ${character.class}`, normalized)) continue;
    results.push({
      id: character.id,
      kind: 'character',
      action: 'open',
      title: character.name,
      subtitle: character.class,
      avatar: character.avatar,
    });
  }

  // Comme auparavant, les éléments recherchés sont ceux de la scène consultée.
  for (const element of room.elements ?? []) {
    // Les liens sont des connexions, pas du contenu : hors recherche.
    if (element.type === 'link') continue;
    const tags = Array.isArray(element.data.tags) ? element.data.tags.join(' ') : '';
    const haystack = `${String(element.data.label || '')} ${String(element.data.text || '')} ${tags} ${element.type}`;
    if (!matches(haystack, normalized)) continue;
    results.push({
      id: element.id,
      kind: 'element',
      action: 'open',
      title: String(element.data.label || element.data.text || element.type),
      subtitle: element.type,
      avatar: String(element.data.image || '/assets/chest.svg'),
    });
  }

  for (const scene of room.scenes ?? []) {
    if (!matches(`${scene.name} ${scene.chapter}`, normalized)) continue;
    const visibility = scene.visibility === 'private' ? 'Privée' : 'Publique';
    results.push({
      id: scene.id,
      kind: 'scene',
      action: 'open',
      title: scene.name,
      subtitle: `Afficher · ${scene.chapter || visibility}`,
    });
    if (isAdmin) {
      const privateScene = scene.visibility === 'private';
      results.push({
        id: scene.id,
        kind: 'scene',
        action: 'activate',
        title: scene.name,
        subtitle: privateScene
          ? 'Scène privée · rendez-la publique pour l’activer'
          : scene.id === room.activeSceneId
            ? 'Réactiver et ramener tous les joueurs'
            : 'Activer et déplacer tous les joueurs',
        disabled: privateScene,
      });
    }
  }

  for (const note of room.notes ?? []) {
    // Les notes de contenu des cartes du tableau ne sont pas des entrées de journal.
    if (note.kind === 'card') continue;
    if (!matches(`${note.title} ${note.author} ${note.content}`, normalized)) continue;
    const preview = String(note.content || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    results.push({
      id: note.id,
      kind: 'journal',
      action: 'open',
      title: note.title,
      subtitle: `Journal · ${note.author}${preview ? ` · ${preview}` : ''}`,
    });
  }

  // Musiques de la campagne : tout le monde peut ouvrir le panel ; seul le MJ
  // voit l'action de diffusion (ou d'arrêt si la piste est déjà en cours),
  // sur le même modèle que les scènes (Afficher / Activer).
  for (const track of room.musicTracks ?? []) {
    if (!matches(`${track.name} ${track.addedBy} musique music audio`, normalized)) continue;
    const size = formatTrackSize(track.size);
    results.push({
      id: track.id,
      kind: 'music',
      action: 'open',
      title: track.name,
      subtitle: ['Ouvrir le panel Musique', size].filter(Boolean).join(' · '),
    });
    if (isAdmin) {
      const isCurrent = room.musicPlayback?.playing === true && room.musicPlayback.trackId === track.id;
      results.push({
        id: track.id,
        kind: 'music',
        action: isCurrent ? 'stop' : 'play',
        title: track.name,
        subtitle: isCurrent ? 'Arrêter la diffusion pour toute la table' : 'Diffuser pour toute la table',
      });
    }
  }

  return results;
}
