import characterSheets from '../../docs/character-sheets.md?raw';
import macros from '../../docs/macros.md?raw';
import api from '../../docs/api.md?raw';
import diceSystems from '../../docs/dice-systems.md?raw';
import type { DocumentationSlug } from './documentation';

/** Sources Markdown canoniques, embarquées par Vite pour les pages /docs. */
export const documentationContent: Record<DocumentationSlug, string> = {
  'character-sheets': characterSheets,
  macros,
  api,
  'dice-systems': diceSystems,
};
