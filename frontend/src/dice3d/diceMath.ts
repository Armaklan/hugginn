import { BoxGeometry, DodecahedronGeometry, IcosahedronGeometry, Matrix4, OctahedronGeometry, Quaternion, TetrahedronGeometry, Vector3 } from 'three';

export type Vec3 = [number, number, number];

export interface DieFace {
  /** Valeur affichée sur la face (1..N). */
  value: number;
  /** Normale unitaire sortante de la face. */
  normal: Vec3;
  /** Centre de la face (pour poser le décalque du numéro). */
  centroid: Vec3;
  /** Triangles de la face (3 sommets chacun), dans le sens sortant. */
  triangles: Vec3[][];
}

export interface DieDefinition {
  sides: number;
  faces: DieFace[];
  /** Rayon englobant (distance max sommet → centre), normalisé à 1. */
  radius: number;
}

export interface ThrowDieSpec {
  sides: number;
  /** Valeur de la face sur laquelle le dé doit s'immobiliser. */
  value: number;
  /** Texte affiché sur cette face (gère les d100 : dizaines/unités, et les
   *  dés à faces 0..N-1 : le résultat 0 s'affiche « 0 » sur la face N). */
  label: string;
  sign: number;
  /** Couleur imposée pour ce dé (#rrggbb) ; absente = couleur du lanceur. */
  color?: string;
  /** Dé à faces 0..N-1 : la face N porte le libellé « 0 ». */
  zeroBased?: boolean;
}

/** Nombre maximum de dés animés simultanément (un d100 compte pour 2). */
export const MAX_ANIMATED_DICE = 12;

// --- Aléatoire déterministe : tous les clients voient le même lancer ---------

export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Construction des dés ----------------------------------------------------

const round4 = (value: number) => Math.round(value * 10000) / 10000;

function triangleNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ab = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const ac = new Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  const normal = ab.cross(ac);
  if (normal.lengthSq() < 1e-12) return [0, 1, 0];
  normal.normalize();
  return [normal.x, normal.y, normal.z];
}

function centroidOf(points: Vec3[]): Vec3 {
  const sum = points.reduce<Vec3>((acc, point) => [acc[0] + point[0], acc[1] + point[1], acc[2] + point[2]], [0, 0, 0]);
  return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length];
}

/** Regroupe les triangles coplanaires en faces logiques (normales à 1e-4 près). */
function clusterTriangles(triangles: Vec3[][]): { normal: Vec3; triangles: Vec3[][] }[] {
  const clusters: { normal: Vector3; triangles: Vec3[][] }[] = [];
  for (const triangle of triangles) {
    const normal = new Vector3(...triangleNormal(triangle[0], triangle[1], triangle[2]));
    const cluster = clusters.find((entry) => entry.normal.dot(normal) > 0.9999);
    if (cluster) cluster.triangles.push(triangle);
    else clusters.push({ normal, triangles: [triangle] });
  }
  return clusters.map((cluster) => ({
    normal: [cluster.normal.x, cluster.normal.y, cluster.normal.z] as Vec3,
    triangles: cluster.triangles,
  }));
}

/** Ordre déterministe des faces : de haut en bas, puis angle autour de Y. */
function byFaceOrder(a: Vec3, b: Vec3): number {
  if (round4(b[1]) !== round4(a[1])) return round4(b[1]) - round4(a[1]);
  const angleA = Math.atan2(a[0], a[2]);
  const angleB = Math.atan2(b[0], b[2]);
  if (round4(angleA) !== round4(angleB)) return angleA - angleB;
  return round4(a[0]) - round4(b[0]) || round4(a[2]) - round4(b[2]);
}

function facesFromGeometry(geometry: { index: unknown; toNonIndexed(): any; getAttribute(name: string): any }): DieFace[] {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = flat.getAttribute('position');
  const triangles: Vec3[][] = [];
  for (let index = 0; index < position.count; index += 3) {
    triangles.push([
      [position.getX(index), position.getY(index), position.getZ(index)],
      [position.getX(index + 1), position.getY(index + 1), position.getZ(index + 1)],
      [position.getX(index + 2), position.getY(index + 2), position.getZ(index + 2)],
    ]);
  }
  return clusterTriangles(triangles)
    .sort((a, b) => byFaceOrder(a.normal, b.normal))
    .map((cluster, index) => ({
      value: index + 1,
      normal: cluster.normal,
      centroid: centroidOf(cluster.triangles.flat()),
      triangles: cluster.triangles,
    }));
}

/**
 * d10 : trapézoèdre pentagonal obtenu comme dual polaire d'un antiprisme
 * pentagonal. Le dual polaire garantit des faces en cerf-volant parfaitement
 * planaires, quelle que soit la proportion de l'antiprisme de départ.
 * HEIGHT = 0.9 (pour RADIUS = 1) donne un dual dont le ratio hauteur/largeur
 * est ≈ 1.0, comme un d10 réel ; un antiprisme plus plat (ex. 0.42) étire
 * fortement le dual sur l'axe Y (ratio > 2).
 */
function buildD10Faces(): DieFace[] {
  const RING = 5;
  const RADIUS = 1;
  const HEIGHT = 0.9;
  const step = (Math.PI * 2) / RING;
  const stagger = Math.PI / RING;
  const vertices: Vec3[] = [];
  for (let k = 0; k < RING; k += 1) {
    const angle = k * step;
    vertices.push([Math.cos(angle) * RADIUS, HEIGHT, Math.sin(angle) * RADIUS]);
  }
  for (let k = 0; k < RING; k += 1) {
    const angle = k * step + stagger;
    vertices.push([Math.cos(angle) * RADIUS, -HEIGHT, Math.sin(angle) * RADIUS]);
  }
  const upper = (k: number) => ((k % RING) + RING) % RING;
  const lower = (k: number) => RING + (((k % RING) + RING) % RING);
  const faceIndices: number[][] = [
    [0, 1, 2, 3, 4],
    [9, 8, 7, 6, 5],
  ];
  for (let k = 0; k < RING; k += 1) {
    faceIndices.push([upper(k), upper(k + 1), lower(k)]);
    faceIndices.push([lower(k), lower(k + 1), upper(k + 1)]);
  }

  // Dual polaire : chaque face de l'antiprisme devient un sommet du d10.
  const dualPoints: Vector3[] = faceIndices.map((indices) => {
    const points = indices.map((index) => new Vector3(...vertices[index]));
    const centroid = points.reduce((acc, point) => acc.add(point), new Vector3()).divideScalar(points.length);
    const normal = new Vector3().crossVectors(
      new Vector3().subVectors(points[1], points[0]),
      new Vector3().subVectors(points[2], points[0]),
    );
    if (normal.lengthSq() < 1e-12) normal.set(0, 1, 0);
    normal.normalize();
    if (normal.dot(centroid) < 0) normal.negate(); // normale sortante
    const offset = normal.dot(points[0]);
    return normal.clone().divideScalar(Math.max(offset, 1e-6));
  });

  // Chaque sommet de l'antiprisme devient une face (cerf-volant) du d10.
  const scale = Math.max(...dualPoints.map((point) => point.length()));
  const faces: DieFace[] = [];
  for (let vertexIndex = 0; vertexIndex < vertices.length; vertexIndex += 1) {
    const incident = faceIndices
      .map((indices, faceIndex) => ({ indices, faceIndex }))
      .filter((entry) => entry.indices.includes(vertexIndex));
    if (incident.length < 3) continue;
    const normal = new Vector3(...vertices[vertexIndex]).normalize();
    const points = incident.map((entry) => dualPoints[entry.faceIndex].clone().divideScalar(scale));
    // Ordonne les sommets autour de la normale pour former le cerf-volant.
    const reference = Math.abs(normal.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const basisU = new Vector3().crossVectors(normal, reference).normalize();
    const basisV = new Vector3().crossVectors(normal, basisU).normalize();
    points.sort((a, b) =>
      Math.atan2(a.dot(basisV), a.dot(basisU)) - Math.atan2(b.dot(basisV), b.dot(basisU)));
    const toVec3 = (point: Vector3): Vec3 => [point.x, point.y, point.z];
    const ordered = points.map(toVec3);
    const triangles: Vec3[][] = [];
    for (let index = 1; index + 1 < ordered.length; index += 1) {
      let triangle = [ordered[0], ordered[index], ordered[index + 1]];
      const winding = triangleNormal(triangle[0], triangle[1], triangle[2]);
      const dot = winding[0] * normal.x + winding[1] * normal.y + winding[2] * normal.z;
      if (dot < 0) triangle = [triangle[0], triangle[2], triangle[1]];
      triangles.push(triangle);
    }
    faces.push({
      value: 0, // assignée après tri
      normal: [normal.x, normal.y, normal.z],
      centroid: centroidOf(ordered),
      triangles,
    });
  }
  faces.sort((a, b) => byFaceOrder(a.normal, b.normal));
  faces.forEach((face, index) => { face.value = index + 1; });
  return faces;
}

const dieCache = new Map<number, DieDefinition>();

export function buildDie(sides: number): DieDefinition {
  const cached = dieCache.get(sides);
  if (cached) return cached;
  let faces: DieFace[];
  if (sides === 4) faces = facesFromGeometry(new TetrahedronGeometry(1, 0));
  else if (sides === 6) faces = facesFromGeometry(new BoxGeometry(2 / Math.sqrt(3), 2 / Math.sqrt(3), 2 / Math.sqrt(3)));
  else if (sides === 8) faces = facesFromGeometry(new OctahedronGeometry(1, 0));
  else if (sides === 10) faces = buildD10Faces();
  else if (sides === 12) faces = facesFromGeometry(new DodecahedronGeometry(1, 0));
  else if (sides === 20) faces = facesFromGeometry(new IcosahedronGeometry(1, 0));
  else throw new Error(`Type de dé non supporté : d${sides}`);
  const radius = Math.max(...faces.flatMap((face) => face.triangles.flat()).map((vertex) => Math.hypot(vertex[0], vertex[1], vertex[2])));
  const definition: DieDefinition = { sides, faces, radius: radius || 1 };
  dieCache.set(sides, definition);
  return definition;
}

// --- Orientation d'arrivée ----------------------------------------------------

/**
 * Quaternion qui amène la normale de la face sur l'axe +Y (face visible vers
 * le haut), puis applique une rotation libre autour de Y pour varier les lancers.
 */
export function faceUpQuaternion(normal: Vec3, spin: number): [number, number, number, number] {
  const up = new Vector3(0, 1, 0);
  const align = new Quaternion().setFromUnitVectors(new Vector3(...normal).normalize(), up);
  const spun = new Quaternion().setFromAxisAngle(up, spin).multiply(align);
  return [spun.x, spun.y, spun.z, spun.w];
}

function orthogonalize(up: Vector3, normal: Vector3): Vector3 {
  const projected = up.clone().addScaledVector(normal, -up.dot(normal));
  if (projected.lengthSq() < 1e-8) {
    const fallback = Math.abs(normal.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    projected.copy(fallback).addScaledVector(normal, -fallback.dot(normal));
  }
  return projected.normalize();
}

/**
 * Quaternion qui envoie une base locale (normale de face + haut du numéro) vers
 * une base monde (direction retenue + haut à l'écran) : la face visée pointe
 * exactement vers `toNormal` et son numéro apparaît droit. Les vecteurs sont
 * normalisés et ré-orthogonalisés défensivement.
 */
export function basisQuaternion(fromNormal: Vec3, fromUp: Vec3, toNormal: Vec3, toUp: Vec3): [number, number, number, number] {
  const nLocal = new Vector3(...fromNormal).normalize();
  const uLocal = orthogonalize(new Vector3(...fromUp), nLocal);
  const nWorld = new Vector3(...toNormal).normalize();
  const uWorld = orthogonalize(new Vector3(...toUp), nWorld);
  const xLocal = new Vector3().crossVectors(uLocal, nLocal);
  const xWorld = new Vector3().crossVectors(uWorld, nWorld);
  const mLocal = new Matrix4().makeBasis(xLocal, uLocal, nLocal);
  const mWorld = new Matrix4().makeBasis(xWorld, uWorld, nWorld);
  const rotation = new Matrix4().multiplyMatrices(mWorld, mLocal.transpose());
  const quaternion = new Quaternion().setFromRotationMatrix(rotation);
  return [quaternion.x, quaternion.y, quaternion.z, quaternion.w];
}

// --- Décomposition d'un jet en dés animables ---------------------------------

export interface RollLike {
  groups?: {
    count: number;
    sides: number;
    sign: number;
    results: number[];
    color?: string;
    zeroBased?: boolean;
  }[];
  results?: number[];
}

function percentileDice(value: number): ThrowDieSpec[] {
  const clamped = Math.max(1, Math.min(100, Math.round(value)));
  if (clamped === 100) {
    return [
      { sides: 10, value: 1, label: '00', sign: 1 },
      { sides: 10, value: 10, label: '0', sign: 1 },
    ];
  }
  const tens = Math.floor(clamped / 10) * 10;
  const units = clamped % 10;
  return [
    { sides: 10, value: tens / 10 + 1, label: String(tens).padStart(2, '0'), sign: 1 },
    { sides: 10, value: units === 0 ? 10 : units, label: units === 0 ? '0' : String(units), sign: 1 },
  ];
}

/**
 * Transforme un jet (groupes de dés) en liste de dés à animer. Un d100 devient
 * deux d10 (dizaines + unités). Un dé « zeroBased » (faces 0..N-1, ex. Qin)
 * anime le résultat 0 sur la face N avec le libellé « 0 ». La couleur imposée
 * du groupe est propagée à chaque dé. La liste est plafonnée à MAX_ANIMATED_DICE,
 * le reste est compté dans `overflow`.
 */
export function describeRollDice(roll: RollLike, maxDice = MAX_ANIMATED_DICE): { dice: ThrowDieSpec[]; overflow: number } {
  const specs: ThrowDieSpec[] = [];
  const groups = roll.groups || [];
  // Les opérateurs g/l et >/< ne filtrent pas les résultats bruts : tous les
  // dés lancés sont animés, le détail du panel indique ceux qui comptent.
  for (const group of groups) {
    for (const result of group.results) {
      if (group.sides === 100 && !group.zeroBased) {
        for (const spec of percentileDice(result)) specs.push({ ...spec, sign: group.sign, ...(group.color ? { color: group.color } : {}) });
      } else if ([4, 6, 8, 10, 12, 20].includes(group.sides)) {
        // Faces 0..N-1 : le résultat 0 correspond à la face N (libellé « 0 »).
        const value = group.zeroBased && result === 0 ? group.sides : result;
        specs.push({
          sides: group.sides,
          value,
          label: String(result),
          sign: group.sign,
          ...(group.color ? { color: group.color } : {}),
          ...(group.zeroBased ? { zeroBased: true } : {}),
        });
      }
    }
  }
  if (specs.length <= maxDice) return { dice: specs, overflow: 0 };
  return { dice: specs.slice(0, maxDice), overflow: specs.length - maxDice };
}

// --- Couleurs -----------------------------------------------------------------

export { contrastTextColor } from '../diceColors';
