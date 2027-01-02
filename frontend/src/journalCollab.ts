import { WebsocketProvider } from 'y-websocket';
import type * as Y from 'yjs';
import { getStoredToken } from './api';

/**
 * Canal Yjs des journals : même origine que le WebSocket de campagne,
 * chemin `/yjs`. Le provider se connecte à `/yjs/<noteId>?room=…&token=…`
 * avec `hugginnInit=1` pour participer à l'initialisation unique du Markdown.
 */
export function journalYjsServerUrl(): string {
  const configured = import.meta.env.VITE_WS_URL as string | undefined;
  if (configured) {
    const url = new URL(configured);
    url.pathname = '/yjs';
    url.search = '';
    return url.toString().replace(/\/+$/, '');
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/yjs`;
}

export function createJournalProvider(roomId: string, noteId: string, doc: Y.Doc): WebsocketProvider {
  const token = getStoredToken();
  return new WebsocketProvider(journalYjsServerUrl(), noteId, doc, {
    params: { room: roomId, hugginnInit: '1', ...(token ? { token } : {}) },
  });
}
