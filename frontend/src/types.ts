export type ElementType = 'token' | 'image' | 'note' | 'shape' | 'text' | 'draw';
export type Tool = 'select' | 'pan' | 'draw' | 'note' | 'text' | 'shape' | 'image';

export interface ElementData {
  label?: string;
  image?: string;
  color?: string;
  ring?: string;
  status?: string;
  text?: string;
  author?: string;
  shape?: 'rect' | 'ellipse';
  fill?: string;
  strokeWidth?: number;
  dashed?: boolean;
  fontSize?: number;
  align?: 'left' | 'center' | 'right';
  points?: [number, number][];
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
  avatar: string;
  color: string;
  hp: number;
  maxHp: number;
  status: string;
  stats: Record<string, number>;
}

export interface ChatMessage {
  id: string;
  author: string;
  avatar: string;
  color: string;
  text: string;
  createdAt: string;
}

export interface DiceRoll {
  id: string;
  author: string;
  avatar: string;
  color: string;
  formula: string;
  results: number[];
  modifier: number;
  total: number;
  createdAt: string;
}

export interface RoomState {
  id: string;
  name: string;
  scene: string;
  chapter: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  board: BoardSettings;
  elements: BoardElement[];
  characters: Character[];
  messages: ChatMessage[];
  rolls: DiceRoll[];
}

export interface Presence {
  id: string;
  name: string;
  role: string;
  avatar: string;
  color: string;
  cursor?: { x: number; y: number } | null;
}

export interface Camera {
  x: number;
  y: number;
  scale: number;
}

export interface ToastMessage {
  id: number;
  text: string;
  kind?: 'success' | 'info' | 'error';
}
