/** Validation et lecture des images d'avatar (clic ou glisser-déposer). */

export const AVATAR_MAX_FILE_SIZE = 2 * 1024 * 1024; // 2 Mo en entrée
export const AVATAR_OUTPUT_SIZE = 256;
const ACCEPTED_TYPES = /^image\/(png|jpe?g|webp|gif)$/;

/** Retourne un message d'erreur, ou null si le fichier est acceptable. */
export function validateAvatarFile(file: { type: string; size: number }): string | null {
  if (!ACCEPTED_TYPES.test(file.type)) return 'Format image attendu (PNG, JPEG, WebP ou GIF).';
  if (file.size <= 0) return 'Fichier vide.';
  if (file.size > AVATAR_MAX_FILE_SIZE) return 'Image trop lourde (2 Mo maximum).';
  return null;
}

function readAsDataURL(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Lecture de l’image impossible.'));
    reader.readAsDataURL(file);
  });
}

/** Réduit l'image à 256 px via canvas ; retourne l'original si indisponible. */
async function downscale(dataUrl: string, type: string): Promise<string> {
  if (type === 'image/gif') return dataUrl; // préserve l'animation
  if (typeof document === 'undefined') return dataUrl;
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Image illisible.'));
      image.src = dataUrl;
    });
    const scale = Math.min(1, AVATAR_OUTPUT_SIZE / Math.max(image.width, image.height));
    if (scale >= 1 && dataUrl.length < 200_000) return dataUrl;
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return dataUrl;
    context.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL('image/webp', 0.85);
  } catch {
    return dataUrl;
  }
}

/** Lit et valide un fichier image : data URL prête à enregistrer. */
export async function readAvatarFile(file: File): Promise<string> {
  const error = validateAvatarFile(file);
  if (error) throw new Error(error);
  const dataUrl = await readAsDataURL(file);
  if (!dataUrl.startsWith('data:image/')) throw new Error('Lecture de l’image impossible.');
  return downscale(dataUrl, file.type);
}
