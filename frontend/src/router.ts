import { useCallback, useEffect, useState } from 'react';

/**
 * Routage minimal par History API :
 *   /              → accueil (connexion ou choix de campagne)
 *   /admin         → interface d'administration
 *   /docs          → documentation publique intégrée
 *   /docs/:slug    → guide de documentation
 *   /invite/:token → page publique d'invitation (création de compte / connexion)
 *   /campaign/:id  → lien fixe vers le cœur d'une campagne
 *   /campaign/:id/characters/:characterId → fiche autonome détachable
 *   /campaign/:id/journal/:noteId         → journal autonome détachable
 */

export type Route =
  | { name: 'home' }
  | { name: 'admin' }
  | { name: 'docs'; slug: string | null }
  | { name: 'invite'; token: string }
  | { name: 'campaign'; campaignId: string }
  | { name: 'character'; campaignId: string; characterId: string }
  | { name: 'journal'; campaignId: string; noteId: string }
  | { name: 'not-found' };

export function parseRoute(path: string): Route {
  const cleaned = path.replace(/\/+$/, '') || '/';
  if (cleaned === '/') return { name: 'home' };
  if (cleaned === '/admin') return { name: 'admin' };
  const docsMatch = cleaned.match(/^\/docs(?:\/([a-zA-Z0-9-]{1,64}))?$/);
  if (docsMatch) return { name: 'docs', slug: docsMatch[1] ?? null };
  const inviteMatch = cleaned.match(/^\/invite\/([a-f0-9]{16,128})$/);
  if (inviteMatch) return { name: 'invite', token: inviteMatch[1] };
  const characterMatch = cleaned.match(/^\/campaign\/([a-zA-Z0-9_-]{1,64})\/characters\/([a-zA-Z0-9_-]{1,64})$/);
  if (characterMatch) return { name: 'character', campaignId: characterMatch[1], characterId: characterMatch[2] };
  const journalMatch = cleaned.match(/^\/campaign\/([a-zA-Z0-9_-]{1,64})\/journal\/([a-zA-Z0-9_-]{1,64})$/);
  if (journalMatch) return { name: 'journal', campaignId: journalMatch[1], noteId: journalMatch[2] };
  const match = cleaned.match(/^\/campaign\/([a-zA-Z0-9_-]{1,64})$/);
  if (match) return { name: 'campaign', campaignId: match[1] };
  return { name: 'not-found' };
}

export function navigate(to: string) {
  window.history.pushState({}, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.pathname));
  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return route;
}

export function useNavigate() {
  return useCallback((to: string) => navigate(to), []);
}
