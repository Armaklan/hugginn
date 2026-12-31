/** Helpers purs de construction d'URL de fichiers servis par l'API. */

/** Vrai si l'URL désigne une ressource protégée de l'API Hugginn (chemin /api/). */
export function isApiResourceUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith('/api/');
}

/** Ajoute un paramètre de query à une URL (gère le « ? » ou « & » existant). */
export function appendQueryParam(url: string, key: string, value: string): string {
  return url + (url.includes('?') ? '&' : '?') + encodeURIComponent(key) + '=' + encodeURIComponent(value);
}
