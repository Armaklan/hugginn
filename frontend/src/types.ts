import type { CharacterSheet, SheetValues } from '../../shared/characterSheet.js';
import type { DiceSystem } from '../../shared/diceSystems.js';
import type { ThemeCustom, ThemeId } from '../../shared/themes.js';
import type { ShapeKind } from './shapes';

export type {
  CharacterSheet, SheetValues, SheetElement, SheetSection, SheetAction,
  SheetSelectOption, SheetColumnElement, SheetScalar, SheetRow,
  SheetState, SheetStateModifier, SheetParamElement,
} from '../../shared/characterSheet.js';
export type { DiceSystem, DiceSystemDie, DiceSystemFlag } from '../../shared/diceSystems.js';
export type { ThemeCustom, ThemeId } from '../../shared/themes.js';

export type ElementType = 'token' | 'image' | 'note' | 'shape' | 'text' | 'draw' | 'card' | 'link' | 'gauge';
export type Tool = 'select' | 'pan' | 'draw' | 'note' | 'text' | 'shape' | 'card' | 'link' | 'gauge';

/** Rectangle de rognage en coordonnées relatives (0..1) du contenu source. */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Forme de rognage géométrique (clip CSS) ; 'rect' = aucun rognage en forme. */
export type CropShape = ShapeKind | 'circle';

export interface ElementData {
  label?: string;
  image?: string;
  color?: string;
  ring?: string;
  status?: string;
  text?: string;
  author?: string;
  /** Forme (type 'shape') : kind géométrie, voir shapes.ts. */
  shape?: ShapeKind;
  fill?: string;
  strokeWidth?: number;
  dashed?: boolean;
  fontSize?: number;
  align?: 'left' | 'center' | 'right';
  points?: [number, number][];
  /** Carte : identifiants de la note liée (contenu riche) et tags affichés. */
  noteId?: string;
  tags?: string[];
  /** Lien (type 'link') : ids des deux éléments reliés dans la même scène. */
  from?: string;
  to?: string;
  /** Lien : courbure signée en fraction de la distance (-1..1, 0 = droit). */
  curve?: number;
  /** Lien : flèches à chaque extrémité. */
  arrowFrom?: boolean;
  arrowTo?: boolean;
  /** Cadran (type 'gauge') : forme 'round' (anneau) ou 'bar' (barre).
   *  `color` = couleur des tronçons remplis, `fill` = couleur de fond,
   *  `label` = libellé affiché en dessous. */
  gaugeShape?: 'round' | 'bar';
  /** Cadran : nombre de tronçons (1..24). */
  segments?: number;
  /** Cadran : nombre de tronçons remplis (0..segments). */
  filled?: number;
  /** Rognage (image/token) : sous-rectangle visible du contenu, en coordonnées
   *  relatives (0..1) du contenu source. Absent = cadre complet. Voir elementCrop.ts. */
  crop?: CropRect;
  /** Rognage en forme géométrique (image/token) : clip CSS ovale, cercle, losange…
   *  Absent, null ou 'rect' = rendu rectangle d'origine. */
  cropShape?: CropShape | null;
  /** Lien « Lien vers » (navigation) : cible sérialisée « kind:id » — element,
   *  character, note ou scene (voir linkTarget.ts). Un identifiant nu historique
   *  est lu comme un élément du tableau. Un clic simple sur la source suit le
   *  lien : caméra sur un élément, ouverture de la cible externe sinon.
   *  Absent ou null = pas de lien. */
  linkTo?: string | null;
  [key: string]: unknown;
}

export interface BoardElement {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  z: number;
  data: ElementData;
  /** Position verrouillée : ni déplacement ni redimensionnement. */
  locked?: boolean;
  /** Identifiant de groupe partagé par les éléments groupés ensemble (null = patch de dissociation). */
  groupId?: string | null;
}

/** Patch unitaire appliqué à un élément, y compris en lot (elements:patch). */
export interface ElementPatch {
  id: string;
  patch: Partial<BoardElement>;
}

export interface BoardBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface BoardSettings {
  /** Dimensions de l’image de carte d’origine, pas une limite du board. */
  width: number;
  height: number;
  /** Bornes extensibles du monde, y compris dans les coordonnées négatives. */
  bounds?: BoardBounds;
  background: string;
  gridSize: number;
  gridVisible: boolean;
  backgroundColor: string;
}

export interface Character {
  id: string;
  name: string;
  class: string;
  level: number;
  player: string;
  /** Compte joueur associé ; null pour une fiche non attribuée ou historique. */
  ownerId?: string | null;
  /** Droit calculé par le serveur pour l'utilisateur courant. */
  canEdit?: boolean;
  avatar: string;
  color: string;
  hp: number;
  maxHp: number;
  status: string;
  stats: Record<string, number>;
  /** Fiche dynamique : snapshot du template et valeurs typées. Absent sur les fiches historiques. */
  templateId?: string;
  templateName?: string;
  sheet?: CharacterSheet;
  values?: SheetValues;
  /** États actifs (ids d'états du template) ; absents sur les fiches historiques. */
  states?: string[];
}

export interface ChatMessage {
  id: string;
  author: string;
  avatar: string;
  color: string;
  text: string;
  createdAt: string;
}

export type DiceRollOperator = 'g' | 'l' | '>' | '<';

export interface DiceRollGroup {
  count: number;
  sides: number;
  sign: number;
  /** Tous les résultats bruts, y compris les dés non conservés et les relances. */
  results: number[];
  /** Couleur 3D imposée par la formule (« #rrggbb ») ou le système de dés. */
  color?: string;
  /** Rôle du dé dans un système déclaratif (ex. « yin »), avec son libellé. */
  role?: string;
  label?: string;
  /** Faces 0..N-1 (systèmes type Qin) : le résultat 0 s'anime sur la face N. */
  zeroBased?: boolean;
  /** Dés explosifs (suffixes « e »/« E ») : 'once' = une relance si maximum,
   *  'repeat' = relance tant que le maximum sort. results contient alors plus
   *  de valeurs que count (relances comprises). */
  explosive?: 'once' | 'repeat';
  /** Opérateur facultatif : g/l conservent des dés, >/< comptent les réussites. */
  operator?: DiceRollOperator;
  /** Nombre de dés conservés ou seuil de comparaison. */
  operand?: number;
  /** Valeurs conservées pour g/l, dans l’ordre de sélection. */
  keptResults?: number[];
  /** Valeurs qui satisfont la comparaison >/<. */
  matchedResults?: number[];
  /** Contribution avant sign pour un groupe avec opérateur ; absente sinon et sur les anciens jets. */
  total?: number;
}

export interface DiceRollFlag {
  id: string;
  label: string;
}

export interface DiceRoll {
  id: string;
  author: string;
  avatar: string;
  color: string;
  formula: string;
  groups?: DiceRollGroup[];
  results: number[];
  modifier: number;
  total: number;
  createdAt: string;
  /** Couleur des dés 3D du lanceur au moment du jet. */
  diceColor?: string;
  /** Jeton du système de dés déclaratif utilisé (ex. « dQin »). */
  system?: string;
  /** Drapeaux actifs du système (critiques, dominance…). */
  flags?: DiceRollFlag[];
}

export interface JournalNote {
  id: string;
  title: string;
  content: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  /** 'card' pour les notes dont le contenu appartient à une carte du tableau. */
  kind?: string;
  /** Visibilité du journal : 'private' = MJ + joueurs autorisés uniquement. */
  visibility?: 'public' | 'private';
  /** Joueurs autorisés à ouvrir un journal privé (projection MJ seulement). */
  allowedUserIds?: string[];
}

/** Piste musicale de la campagne. La data URL audio reste côté serveur :
 *  le client la récupère via la route dédiée /music/:id/audio. */
export interface MusicTrack {
  id: string;
  /** Nom libre, indépendant du nom du fichier d'origine. */
  name: string;
  mimeType: string;
  /** Taille binaire approximative, pour l'affichage. */
  size: number;
  addedBy: string;
  createdAt: string;
}

/** Lecture diffusée à toute la campagne (seul l'administrateur la pilote). */
export interface MusicPlayback {
  trackId: string | null;
  playing: boolean;
  startedAt: string | null;
  startedBy: string | null;
}

export type SceneVisibility = 'public' | 'private';

/** Dossier de campagne rangeant des personnages ou des pistes de musique.
 *  Données partagées gérées par le MJ ; l'état plié/déplié est local à chaque
 *  client (folders.ts), jamais synchronisé. */
export interface Folder {
  id: string;
  name: string;
  /** Identifiants des éléments rangés (personnages ou pistes selon la collection). */
  itemIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SceneSummary {
  id: string;
  name: string;
  chapter: string;
  visibility: SceneVisibility;
  /** Couleur de fond du tableau blanc ('' = couleur du thème actif). */
  backgroundColor: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoomState {
  id: string;
  name: string;
  /** Scène actuellement consultée par ce client (navigation individuelle). */
  sceneId: string | null;
  scene: string;
  chapter: string;
  sceneVisibility: SceneVisibility | null;
  /** Scène diffusée à toute la campagne, distincte de la scène consultée. */
  activeSceneId: string | null;
  /** Uniquement les scènes que le serveur autorise ce client à voir. */
  scenes: SceneSummary[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  board: BoardSettings;
  elements: BoardElement[];
  characters: Character[];
  messages: ChatMessage[];
  rolls: DiceRoll[];
  notes: JournalNote[];
  /** Bibliothèque musicale de la campagne (métadonnées seulement). */
  musicTracks: MusicTrack[];
  /** Lecture diffusée à toute la campagne par le MJ. */
  musicPlayback: MusicPlayback;
  /** Thème graphique de la campagne, appliqué par tous les clients. */
  theme: ThemeId;
  /** Personnalisation des couleurs de base par le MJ (surcharges éparses du
   *  thème courant) ; null = thème pur. */
  themeCustom: ThemeCustom | null;
  /** Systèmes de dés déclaratifs de la campagne (jetons « d… » utilisables
   *  dans les formules), saisis par le MJ ou contribués par les templates. */
  diceSystems: DiceSystem[];
  /** Dossiers rangeant les personnages de la campagne (gérés par le MJ). */
  characterFolders: Folder[];
  /** Dossiers rangeant les musiques de la bibliothèque (gérés par le MJ). */
  musicFolders: Folder[];
  /** Dossiers rangeant les blocs-notes du journal (gérés par le MJ). */
  journalFolders: Folder[];
  /** Indique si l'utilisateur courant est le MJ de cette campagne. */
  isGm: boolean;
}

export interface Presence {
  id: string;
  name: string;
  role: string;
  avatar: string;
  color: string;
  /** Couleur des dés 3D de ce joueur (persistée sur son compte). */
  diceColor: string;
  /** Identifiant du compte utilisateur (null pour les clients anonymes/API). */
  userId?: string | null;
  cursor?: { x: number; y: number } | null;
  sceneId?: string | null;
}

export interface Camera {
  x: number;
  y: number;
  scale: number;
}

export interface BoardCenterRequest {
  elementId: string;
  sceneId: string;
}

export interface ToastMessage {
  id: number;
  text: string;
  kind?: 'success' | 'info' | 'error';
}

/** Snackbar éphémère au-dessus de la saisie rapide (jets de dés et messages
 *  reçues quand le panel destination est fermé). Pour les jets, `roll` porte
 *  le jet complet : la snackbar le présente comme le « dernier jet » du panel
 *  Dés (résultat en gros à gauche, formule, détail, badges de critique). */
export interface SnackbarMessage {
  id: number;
  kind: 'roll' | 'message';
  author: string;
  /** Texte du message (snackbars de message) ; les jets sont rendus via `roll`. */
  text?: string;
  avatar?: string;
  color?: string;
  /** Jet complet à présenter (snackbars de jet). */
  roll?: DiceRoll;
}

// --- Authentification et administration ---

export type UserRole = 'admin' | 'mj' | 'user';

export interface User {
  id: string;
  login: string;
  displayName: string;
  role: UserRole;
  campaignIds: string[];
  createdAt: string;
  diceColor?: string;
}

export interface Campaign {
  id: string;
  name: string;
  templateIds: string[];
  /** Identifiant du Maître du jeu assigné à cette campagne (null si aucun). */
  gmId: string | null;
  /** Vrai si l'utilisateur connecté est le MJ de cette campagne. Projeté par le
   *  serveur dans les listes de campagnes de l'utilisateur (login, /api/auth/me) ;
   *  absent des listings d'administration. */
  isGm?: boolean;
  createdAt: string;
}

export interface CharacterTemplate {
  id: string;
  name: string;
  createdAt: string;
  schemaId?: string;
  description?: string;
  valid?: boolean;
  /** Erreur de validation quand valid === false (template reste éditable pour correction). */
  validationError?: string;
  schema?: CharacterSheet;
}

export interface AdminOverview {
  users: User[];
  campaigns: Campaign[];
  templates: CharacterTemplate[];
}
