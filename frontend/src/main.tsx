import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { parseRoute } from './router';
import { applyTheme, cachedTheme, cachedThemeCustom } from './themes';

// Sur une route de campagne, applique aussitôt le dernier thème connu de ce
// poste pour éviter un flash du thème standard pendant le chargement de la salle.
const initialRoute = parseRoute(window.location.pathname);
if (initialRoute.name === 'campaign' || initialRoute.name === 'character' || initialRoute.name === 'journal') {
  applyTheme(cachedTheme(), cachedThemeCustom());
}

createRoot(document.getElementById('root')!).render(<App />);
