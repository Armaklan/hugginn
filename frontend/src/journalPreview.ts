/**
 * Extrait en texte brut d'une note de journal pour l'aperçu de liste.
 *
 * Le contenu est du markdown sérialisé par Milkdown, qui peut contenir du
 * HTML brut — notamment `<br />` pour les paragraphes vides (préservation
 * des lignes vides au round-trip, comportement intentionnel de Milkdown).
 * On retire balises et syntaxe pour ne garder que le texte lisible.
 */
export function notePreview(content: string, maxLength = 80): string {
  const text = content
    // Auto-liens <https://…> avant le retrait des balises HTML
    .replace(/<((?:https?|mailto):[^>]+)>/g, '$1')
    // Blocs de code délimités par des triples backticks
    .replace(/```[\s\S]*?```/g, ' ')
    // Code en ligne
    .replace(/`([^`]*)`/g, '$1')
    // HTML brut (<br />, <div>, …)
    .replace(/<[^>]*>/g, ' ')
    // Images ![alt](url) → alt
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    // Liens référence [texte][ref] → texte
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    // Liens [texte](url) → texte
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    // Titres en début de ligne
    .replace(/^#{1,6}\s+/gm, '')
    // Citations en début de ligne
    .replace(/^>\s?/gm, '')
    // Puces et listes numérotées en début de ligne
    .replace(/^[ \t]*([-*+]|\d+[.)])[ \t]+/gm, '')
    // Gras, italique, barré
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    // Entités HTML courantes (après le retrait des balises)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, '\'')
    // Espaces
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength).trimEnd()}…` : text;
}
