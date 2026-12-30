import { useCallback, useEffect, useState } from 'react';

/**
 * Routage minimal par History API :
 *   /              → accueil (connexion ou choix de campagne)
 *   /admin         → interface d'administration
 *   /campaign/:id  → lien fixe vers le cœur d'une campagne
 *   /campaign/:id/characters/:characterId → fiche autonome détachable
 */

export type Route =
  | { name: 'home' }
  | { name: 'admin' }
  | { name: 'campaign'; campaignId: string }
  | { name: 'character'; campaignId: string; characterId: string }
  | { name: 'not-found' };

export function parseRoute(path: string): Route {
  const cleaned = path.replace(/\/+$/, '') || '/';
  if (cleaned === '/') return { name: 'home' };
  if (cleaned === '/admin') return { name: 'admin' };
  const characterMatch = cleaned.match(/^\/campaign\/([a-zA-Z0-9_-]{1,64})\/characters\/([a-zA-Z0-9_-]{1,64})$/);
  if (characterMatch) return { name: 'character', campaignId: characterMatch[1], characterId: characterMatch[2] };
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
