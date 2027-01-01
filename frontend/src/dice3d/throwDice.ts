import {
  AmbientLight, BufferGeometry, CanvasTexture, Color, DirectionalLight, Euler, Float32BufferAttribute,
  Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Quaternion,
  Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import type { DiceRoll } from '../types';
import { contrastTextColor } from '../diceColors';
import {
  buildDie, basisQuaternion, describeRollDice, hashString, mulberry32,
  type DieFace, type ThrowDieSpec,
} from './diceMath';

export interface ThrowOptions {
  reducedMotion?: boolean;
  onDone: () => void;
}

export interface ThrowHandle {
  cancel: () => void;
}

const DEFAULT_DIE_COLOR = '#d7b46a';
/** 0 = face retenue vers le haut, 1 = parfaitement face à la caméra. */
const FACE_ON_BLEND = 0.85;
const TUMBLE_MIN_MS = 1250;
const TUMBLE_SPREAD_MS = 350;
const STAGGER_MS = 70;
const HOLD_MS = 1500;
const FADE_MS = 450;

const DIE_SCALE: Record<number, number> = { 4: 0.4, 6: 0.34, 8: 0.39, 10: 0.4, 12: 0.39, 20: 0.4 };

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

interface AnimatedDie {
  group: Group;
  spec: ThrowDieSpec;
  rest: Vector3;
  start: Vector3;
  qStart: Quaternion;
  qMid: Quaternion;
  qFinal: Quaternion;
  delay: number;
  tumble: number;
  materials: { material: MeshStandardMaterial | MeshBasicMaterial; baseOpacity: number }[];
}

function randomQuaternion(rand: () => number): Quaternion {
  return new Quaternion().setFromEuler(new Euler(rand() * Math.PI * 2, rand() * Math.PI * 2, rand() * Math.PI * 2));
}

/** Orientation du décalque « number » : texte lisible depuis la caméra. */
function decalQuaternion(face: DieFace, cameraPosition: Vector3, dieCenter: Vector3): Quaternion {
  const normal = new Vector3(...face.normal).normalize();
  const quaternion = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), normal);
  const centroid = new Vector3(...face.centroid).add(dieCenter);
  const toCamera = cameraPosition.clone().sub(centroid).normalize();
  // Le haut du texte pointe à l'opposé de la caméra (comme une page posée sur une table).
  let desiredUp = toCamera.clone().negate().sub(normal.clone().multiplyScalar(toCamera.clone().negate().dot(normal)));
  if (desiredUp.lengthSq() < 0.02) {
    const worldUp = new Vector3(0, 1, 0);
    desiredUp = worldUp.sub(normal.clone().multiplyScalar(worldUp.dot(normal)));
  }
  if (desiredUp.lengthSq() < 1e-6) return quaternion;
  desiredUp.normalize();
  const currentUp = new Vector3(0, 1, 0).applyQuaternion(quaternion);
  const cross = new Vector3().crossVectors(currentUp, desiredUp);
  const angle = currentUp.angleTo(desiredUp) * (cross.dot(normal) >= 0 ? 1 : -1);
  return new Quaternion().setFromAxisAngle(normal, angle).multiply(quaternion);
}

function faceExtent(face: DieFace): number {
  const centroid = new Vector3(...face.centroid);
  let extent = 0;
  for (const triangle of face.triangles) {
    for (const vertex of triangle) {
      extent = Math.max(extent, centroid.distanceTo(new Vector3(...vertex)));
    }
  }
  return extent || 0.3;
}

/**
 * Lance les dés d'un jet dans le conteneur fourni (overlay transparent au-dessus
 * de la scène). L'aléatoire est seedé par l'identifiant du jet : tous les
 * clients connectés voient exactement le même lancer, aux latences réseau près.
 * Les dés s'immobilisent sur la valeur réelle du jet, dans la couleur du lanceur.
 */
export function throwDice(container: HTMLElement, roll: DiceRoll, options: ThrowOptions): ThrowHandle {
  const { dice: specs, overflow } = describeRollDice(roll);
  // Couleur de repli : celle du lanceur au moment du jet. Chaque dé peut
  // imposer la sienne (suffixe « #rrggbb » de la formule ou système de dés).
  const rollColor = /^#[0-9a-fA-F]{6}$/.test(roll.diceColor || '') ? roll.diceColor as string : DEFAULT_DIE_COLOR;
  const specColor = (spec: ThrowDieSpec): string =>
    /^#[0-9a-fA-F]{6}$/.test(spec.color || '') ? spec.color as string : rollColor;
  let cancelled = false;
  let done = false;
  let frame = 0;
  let cleanup: (() => void) | null = null;

  const finish = () => {
    if (done || cancelled) return;
    done = true;
    options.onDone();
  };
  const fail = (delayMs: number) => {
    const timer = window.setTimeout(finish, delayMs);
    cleanup = () => window.clearTimeout(timer);
  };

  if (!specs.length || !container.clientWidth || !container.clientHeight) {
    fail(350);
    return { cancel: () => { cancelled = true; cleanup?.(); } };
  }

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    fail(900); // Pas de WebGL : le résultat reste visible dans le panel et le toast.
    return { cancel: () => { cancelled = true; cleanup?.(); } };
  }

  const rand = mulberry32(hashString(roll.id || roll.formula || 'roll'));
  const reducedMotion = Boolean(options.reducedMotion);
  const scene = new Scene();
  const camera = new PerspectiveCamera(36, container.clientWidth / container.clientHeight, 0.1, 100);
  const cameraDistance = 7.4 + Math.max(0, specs.length - 5) * 0.55;
  camera.position.set(0, cameraDistance * 0.82, cameraDistance * 0.95);
  camera.lookAt(0, 0.2, 0);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);

  scene.add(new AmbientLight(0xffffff, 0.9));
  const keyLight = new DirectionalLight(0xffffff, 1.7);
  keyLight.position.set(4, 8, 6);
  scene.add(keyLight);
  const fillLight = new DirectionalLight(0xffffff, 0.55);
  fillLight.position.set(-5, 4, -4);
  scene.add(fillLight);

  const textureCache = new Map<string, CanvasTexture>();
  const labelTexture = (label: string, color: string): CanvasTexture => {
    const key = `${label}|${color}`;
    const cached = textureCache.get(key);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = 128; canvas.height = 128;
    const context = canvas.getContext('2d');
    if (context) {
      context.clearRect(0, 0, 128, 128);
      context.fillStyle = contrastTextColor(color);
      context.font = `bold ${label.length > 1 ? 58 : 74}px 'Space Grotesk', system-ui, sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(label, 64, 70);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    textureCache.set(key, texture);
    return texture;
  };

  const dice: AnimatedDie[] = [];
  const disposables: { dispose(): void }[] = [];
  const spread = Math.min(0.725, 4.25 / Math.max(specs.length, 1));

  specs.forEach((spec, index) => {
    const color = specColor(spec);
    const definition = buildDie(spec.sides);
    const scale = DIE_SCALE[spec.sides] || 0.9;
    const face = definition.faces.find((entry) => entry.value === spec.value) || definition.faces[0];

    const positions: number[] = [];
    for (const triangleFace of definition.faces) {
      for (const triangle of triangleFace.triangles) {
        for (const vertex of triangle) positions.push(vertex[0], vertex[1], vertex[2]);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    disposables.push(geometry);

    const baseMaterial = new MeshStandardMaterial({
      color: new Color(color), flatShading: true, roughness: 0.38, metalness: 0.08,
      transparent: true, opacity: 1,
    });
    disposables.push(baseMaterial);
    const group = new Group();
    group.add(new Mesh(geometry, baseMaterial));
    const materials: AnimatedDie['materials'] = [{ material: baseMaterial, baseOpacity: 1 }];

    // Décalques des numéros, posés sur chaque face. Un dé « zeroBased »
    // (faces 0..N-1) porte le libellé « 0 » sur sa face N.
    const faceLabel = (faceValue: number): string => {
      if (faceValue === spec.value) return spec.label;
      return spec.zeroBased && faceValue === spec.sides ? '0' : String(faceValue);
    };
    const decalQuaternions = new Map<number, Quaternion>();
    for (const decalFace of definition.faces) {
      const decalGeometry = new PlaneGeometry(faceExtent(decalFace) * 1.15, faceExtent(decalFace) * 1.15);
      const decalMaterial = new MeshBasicMaterial({
        map: labelTexture(faceLabel(decalFace.value), color),
        transparent: true, depthWrite: false, toneMapped: false,
        polygonOffset: true, polygonOffsetFactor: -4,
      });
      disposables.push(decalGeometry, decalMaterial);
      const decal = new Mesh(decalGeometry, decalMaterial);
      const normal = new Vector3(...decalFace.normal);
      decal.position.copy(new Vector3(...decalFace.centroid).addScaledVector(normal, 0.012));
      const decalQ = decalQuaternion(decalFace, camera.position, new Vector3());
      decal.quaternion.copy(decalQ);
      decalQuaternions.set(decalFace.value, decalQ);
      group.add(decal);
      materials.push({ material: decalMaterial, baseOpacity: 1 });
    }

    group.scale.setScalar(scale);
    const rest = new Vector3(
      (index - (specs.length - 1) / 2) * spread,
      0.55 * scale + rand() * 0.03,
      (rand() - 0.5) * 0.4,
    );
    const start = new Vector3(
      rest.x * 0.25 + (rand() - 0.5) * 5,
      4.5 + rand() * 2.5,
      -2.5 + rand() * 2,
    );
    const delay = reducedMotion ? 0 : index * STAGGER_MS;
    const tumble = reducedMotion ? 0 : TUMBLE_MIN_MS + rand() * TUMBLE_SPREAD_MS;
    const qStart = randomQuaternion(rand);
    const qMid = randomQuaternion(rand);
    // Face retenue orientée vers l'écran : direction entre « haut » et « caméra »,
    // avec le numéro droit à l'écran (à une petite rotation aléatoire près).
    const toCamera = camera.position.clone().sub(rest).normalize();
    const target = new Vector3(0, 1, 0).multiplyScalar(1 - FACE_ON_BLEND).addScaledVector(toCamera, FACE_ON_BLEND).normalize();
    const worldUp = new Vector3(0, 1, 0);
    const screenUp = worldUp.clone().addScaledVector(target, -worldUp.dot(target));
    if (screenUp.lengthSq() < 1e-6) screenUp.set(0, 0, -1).addScaledVector(target, target.z);
    screenUp.normalize();
    const retainedDecal = decalQuaternions.get(face.value) ?? new Quaternion();
    const textUpLocal = new Vector3(0, 1, 0).applyQuaternion(retainedDecal);
    const [qx, qy, qz, qw] = basisQuaternion(
      face.normal,
      [textUpLocal.x, textUpLocal.y, textUpLocal.z],
      [target.x, target.y, target.z],
      [screenUp.x, screenUp.y, screenUp.z],
    );
    const qFinal = new Quaternion().setFromAxisAngle(target, (rand() - 0.5) * 0.5).multiply(new Quaternion(qx, qy, qz, qw));
    dice.push({ group, spec, rest, start, qStart, qMid, qFinal, delay, tumble, materials });
    group.position.copy(reducedMotion ? rest : start);
    group.quaternion.copy(reducedMotion ? qFinal : qStart);
    scene.add(group);
  });

  let overflowBadge: HTMLDivElement | null = null;
  if (overflow > 0) {
    overflowBadge = document.createElement('div');
    overflowBadge.className = 'dice-overflow-badge';
    overflowBadge.textContent = `+${overflow} dé${overflow > 1 ? 's' : ''}`;
    container.appendChild(overflowBadge);
  }

  const lastLanding = Math.max(...dice.map((die) => die.delay + die.tumble));
  const holdUntil = reducedMotion ? 1600 : lastLanding + HOLD_MS;
  const endAt = holdUntil + FADE_MS;
  const startedAt = performance.now();

  const resizeObserver = new ResizeObserver(() => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  });
  resizeObserver.observe(container);

  const animate = (now: number) => {
    if (cancelled) return;
    const elapsed = now - startedAt;
    for (const die of dice) {
      const local = die.tumble > 0 ? Math.min(Math.max((elapsed - die.delay) / die.tumble, 0), 1) : 1;
      if (die.tumble > 0 && local < 1) {
        const eased = easeOutCubic(local);
        die.group.position.set(
          lerp(die.start.x, die.rest.x, eased),
          lerp(die.start.y, die.rest.y, eased) + Math.abs(Math.sin(local * Math.PI * 2.2)) * (1 - local) * 0.45,
          lerp(die.start.z, die.rest.z, eased),
        );
        if (local < 0.5) die.group.quaternion.slerpQuaternions(die.qStart, die.qMid, local / 0.5);
        else die.group.quaternion.slerpQuaternions(die.qMid, die.qFinal, easeOutCubic((local - 0.5) / 0.5));
      } else {
        die.group.position.copy(die.rest);
        die.group.quaternion.copy(die.qFinal);
      }
      const fade = elapsed > holdUntil ? Math.max(1 - (elapsed - holdUntil) / FADE_MS, 0) : 1;
      for (const entry of die.materials) entry.material.opacity = entry.baseOpacity * fade;
    }
    renderer.render(scene, camera);
    if (elapsed >= endAt) { finish(); cleanup?.(); return; }
    frame = requestAnimationFrame(animate);
  };
  frame = requestAnimationFrame(animate);

  let cleaned = false;
  const disposeAll = () => {
    if (cleaned) return;
    cleaned = true;
    cancelAnimationFrame(frame);
    resizeObserver.disconnect();
    for (const disposable of disposables) disposable.dispose();
    for (const texture of textureCache.values()) texture.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    overflowBadge?.remove();
  };
  cleanup = disposeAll;

  return {
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      disposeAll();
    },
  };
}
