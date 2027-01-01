import type { RoomState } from './types';

// Secours hors ligne pour que l'interface reste consultable si l'API n'est pas encore lancée.
export function createDemoRoom(): RoomState {
  const now = new Date().toISOString();
  return {
    id: 'aldor', name: 'Les Brumes d’Aldor', scene: 'La crypte oubliée', chapter: 'Chapitre 3 · Les profondeurs d’Aldor', revision: 1, createdAt: now, updatedAt: now,
    sceneId: 'main', activeSceneId: 'main', sceneVisibility: 'public',
    scenes: [{ id: 'main', name: 'La crypte oubliée', chapter: 'Chapitre 3 · Les profondeurs d’Aldor', visibility: 'public', backgroundColor: '#171b22', createdAt: now, updatedAt: now }],
    board: { width: 1600, height: 1000, bounds: { minX: 0, minY: 0, maxX: 1600, maxY: 1000 }, background: '/map-crypt.svg', gridSize: 50, gridVisible: true, backgroundColor: '#171b22' },
    elements: [
      { id: 'zone-gardiens', type: 'shape', x: 160, y: 160, width: 360, height: 260, rotation: 0, z: 1, data: { shape: 'ellipse', color: '#b99c62', fill: 'rgba(185,156,98,0.035)', strokeWidth: 2, dashed: true, label: 'SALLE DES GARDIENS' } },
      { id: 'route-1', type: 'draw', x: 0, y: 0, width: 1600, height: 1000, rotation: 0, z: 2, data: { color: '#c5a96b', strokeWidth: 4, dashed: true, points: [[410, 630], [490, 570], [560, 570], [640, 490], [730, 490], [800, 410], [900, 410]] } },
      { id: 'token-lyra', type: 'token', x: 470, y: 505, width: 82, height: 82, rotation: 0, z: 5, data: { label: 'Lyra', image: '/avatars/lyra.svg', color: '#d7b46a', ring: '#f4d58a', status: 'active' } },
      { id: 'token-kael', type: 'token', x: 690, y: 430, width: 82, height: 82, rotation: 0, z: 5, data: { label: 'Kael', image: '/avatars/kael.svg', color: '#7f9fb2', ring: '#a9c7d5', status: 'active' } },
      { id: 'token-brom', type: 'token', x: 325, y: 660, width: 82, height: 82, rotation: 0, z: 5, data: { label: 'Brom', image: '/avatars/brom.svg', color: '#a47d62', ring: '#d0a47d', status: 'active' } },
      { id: 'token-nyx', type: 'token', x: 875, y: 345, width: 82, height: 82, rotation: 0, z: 5, data: { label: 'Nyx', image: '/avatars/nyx.svg', color: '#9b87b8', ring: '#c4b0dc', status: 'active' } },
      { id: 'token-gardien', type: 'token', x: 1190, y: 280, width: 92, height: 92, rotation: 0, z: 5, data: { label: 'Gardien', image: '/avatars/gardien.svg', color: '#a65f58', ring: '#d47b6d', status: 'enemy' } },
      { id: 'link-lyra-gardien', type: 'link', x: 0, y: 0, width: 1, height: 1, rotation: 0, z: 4, data: { from: 'token-lyra', to: 'token-gardien', label: 'Menace', color: '#d47b6d', strokeWidth: 2.5, curve: 0.22, arrowFrom: false, arrowTo: true, dashed: false, fontSize: 13 } },
      { id: 'note-runes', type: 'note', x: 1030, y: 710, width: 245, height: 154, rotation: -3, z: 6, data: { text: 'La porte est scellée.\nTrois runes à trouver avant\nque la lune ne se lève.', color: '#e7c76d', author: 'Note du MJ' } },
      { id: 'chest-1', type: 'image', x: 1260, y: 570, width: 94, height: 94, rotation: 0, z: 4, data: { image: '/assets/chest.svg', label: 'Coffre ancien', color: '#d7b46a' } },
      { id: 'label-entree', type: 'text', x: 190, y: 820, width: 220, height: 40, rotation: 0, z: 3, data: { text: 'ENTRÉE DE LA CRYPTE', color: '#c5b28a', fontSize: 15, align: 'left' } },
      { id: 'card-runes', type: 'card', x: 1180, y: 760, width: 280, height: 170, rotation: 0, z: 7, data: { label: 'Les trois runes', color: '#9b87b8', tags: ['indice', 'porte'], noteId: 'note-card-runes' } },
    ],
    characters: [
      { id: 'lyra', name: 'Lyra Valen', class: 'Rôdeuse', level: 7, player: 'Armand', avatar: '/avatars/lyra.svg', color: '#d7b46a', hp: 32, maxHp: 38, status: 'À vous de jouer', stats: { FOR: 14, DEX: 18, CON: 14, INT: 12, SAG: 16, CHA: 10 } },
      { id: 'kael', name: 'Kael Thorn', class: 'Paladin', level: 7, player: 'Thomas', avatar: '/avatars/kael.svg', color: '#7f9fb2', hp: 41, maxHp: 45, status: 'Prêt', stats: { FOR: 18, DEX: 10, CON: 16, INT: 10, SAG: 12, CHA: 16 } },
      { id: 'brom', name: 'Brom Stone', class: 'Barbare', level: 6, player: 'Marc', avatar: '/avatars/brom.svg', color: '#a47d62', hp: 28, maxHp: 52, status: 'Blessé', stats: { FOR: 18, DEX: 14, CON: 18, INT: 8, SAG: 10, CHA: 12 } },
      { id: 'nyx', name: 'Nyx Ombrelune', class: 'Occultiste', level: 7, player: 'Léa', avatar: '/avatars/nyx.svg', color: '#9b87b8', hp: 24, maxHp: 30, status: 'Prête', stats: { FOR: 8, DEX: 16, CON: 12, INT: 18, SAG: 14, CHA: 16 } },
    ],
    messages: [
      { id: 'welcome-1', author: 'Thomas', avatar: '/avatars/kael.svg', color: '#7f9fb2', text: 'Je m’approche de la porte, je cherche des pièges.', createdAt: now },
      { id: 'welcome-2', author: 'Armand', avatar: '/avatars/lyra.svg', color: '#d7b46a', text: 'Fais-moi un jet de Perception, Thomas.', createdAt: now },
    ],
    rolls: [{ id: 'roll-welcome', author: 'Léa', avatar: '/avatars/nyx.svg', color: '#9b87b8', formula: '1d20 + 5', results: [16], modifier: 5, total: 21, createdAt: now }],
    notes: [
      { id: 'note-demo-runes', title: 'Les trois runes', content: 'La porte est scellée par trois runes.\nÀ trouver avant que la lune ne se lève.', author: 'MJ', createdAt: now, updatedAt: now },
      { id: 'note-card-runes', title: 'Les trois runes', content: 'Trois runes scandent la porte : ** lune **, ** lame ** et ** larme **.\nLes joueurs doivent les associer aux statues de la crypte.', author: 'MJ', createdAt: now, updatedAt: now, kind: 'card' },
    ],
    musicTracks: [],
    musicPlayback: { trackId: null, playing: false, startedAt: null, startedBy: null },
    theme: 'standard',
    themeCustom: null,
    diceSystems: [],
    characterFolders: [],
    musicFolders: [],
    journalFolders: [],
    isGm: true,
  };
}
