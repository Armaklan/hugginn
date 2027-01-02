export type DocumentationSlug = 'character-sheets' | 'macros' | 'api' | 'dice-systems';

export interface DocumentationGuide {
  slug: DocumentationSlug;
  title: string;
  description: string;
}

export const DOCUMENTATION_GUIDES: readonly DocumentationGuide[] = [
  {
    slug: 'character-sheets',
    title: 'Feuilles de personnage',
    description: 'Templates JSON, champs dynamiques, formules, états et migration des fiches.',
  },
  {
    slug: 'macros',
    title: 'Macros JavaScript',
    description: 'Écrire et exécuter des macros MJ avec l’API mise à disposition dans le panel Macro.',
  },
  {
    slug: 'api',
    title: 'API REST et temps réel',
    description: 'Authentification, routes de campagne, WebSocket, Yjs et spécification OpenAPI.',
  },
  {
    slug: 'dice-systems',
    title: 'Systèmes de dés',
    description: 'Déclarer des jetons de dés, des formules de résultat et des drapeaux de campagne.',
  },
];

export function getDocumentationGuide(slug: string | null | undefined): DocumentationGuide | undefined {
  return DOCUMENTATION_GUIDES.find((guide) => guide.slug === slug);
}

export function documentationPath(slug?: string | null): string {
  return slug ? `/docs/${slug}` : '/docs';
}

const GUIDE_HREFS: Record<string, DocumentationSlug> = {
  './character-sheets.md': 'character-sheets',
  'character-sheets.md': 'character-sheets',
  './macros.md': 'macros',
  'macros.md': 'macros',
  './api.md': 'api',
  'api.md': 'api',
  './dice-systems.md': 'dice-systems',
  'dice-systems.md': 'dice-systems',
};

const REPOSITORY_BLOB_URL = 'https://github.com/Armaklan/hugginn/blob/main/';

/** Convertit les liens relatifs des sources Markdown en liens utilisables dans l’application. */
export function mapDocumentationHref(href: string): string {
  const match = href.match(/^([^?#]*)(.*)$/);
  const pathname = match?.[1] ?? href;
  const suffix = match?.[2] ?? '';
  const guide = GUIDE_HREFS[pathname];
  if (guide) return documentationPath(guide) + suffix;
  if (pathname.startsWith('../examples/')) {
    return REPOSITORY_BLOB_URL + pathname.slice('../'.length) + suffix;
  }
  return href;
}

/**
 * Réécrit les liens Markdown hors des blocs de code. Les sources restent
 * lisibles dans le dépôt, tandis que le rendu intégré utilise les routes /docs.
 */
export function rewriteDocumentationLinks(markdown: string): string {
  let fence: '`' | '~' | null = null;
  return markdown.split('\n').map((line) => {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0] as '`' | '~';
      if (fence === null) fence = marker;
      else if (fence === marker) fence = null;
      return line;
    }
    if (fence !== null) return line;
    return line.replace(/(!?\[[^\]]*\])\(([^)\s]+)([^)]*)\)/g, (whole, label: string, href: string, tail: string) => {
      const mapped = mapDocumentationHref(href);
      return mapped === href ? whole : `${label}(${mapped}${tail})`;
    });
  }).join('\n');
}
