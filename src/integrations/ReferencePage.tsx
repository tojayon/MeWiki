import { createRoot } from 'react-dom/client';
import { getLocale, initializeLocale, t } from '../i18n/locale.ts';
import { ResearchLibraryClient } from '../state/researchLibraryClient.ts';
import { initializeAppearance } from '../state/appearance.ts';
import { documentContentCss } from '../styles/documentTheme.ts';
import { readSelection, selectionAddress, type NativeSelection } from './referenceSelection.ts';
import type { MessagePeer, ReferenceRequest } from '../../public/integration/mewiki-host.js';
import '../index.css';

const root = createRoot(document.getElementById('root')!);

async function start() {
  try { initializeLocale(localStorage, navigator.languages); } catch { initializeLocale(undefined, navigator.languages); }
  document.documentElement.lang = getLocale();
  document.title = t('觅维');
  const sdkUrl = '/integration/mewiki-host.js';
  const { referencePeer } = await import(/* @vite-ignore */ sdkUrl);
  const peer: MessagePeer = referencePeer();
  window.addEventListener('pagehide', () => peer.dispose(), { once: true });
  const request = await peer.request('reference.ready') as ReferenceRequest;
  if (request.mode === 'check') {
    // The host may verify an existing selection, never fetch current text.
    peer.handle('reference.check', async input => {
      const selection = input as NativeSelection;
      try { await readSelection(selection); } catch { return 'invalid'; }
      try {
        const current = await new ResearchLibraryClient(fetch.bind(window), selection.libraryId).selection(selection);
        return current.digest === selection.digest ? 'current' : 'changed';
      } catch { return 'unavailable'; }
    });
  } else {
    initializeAppearance();
    const theme = document.createElement('style');
    theme.textContent = documentContentCss;
    document.head.prepend(theme);
    const { ReferenceSurface, ReferencePicker, ReferenceReader } = await import('./ReferenceSurface.tsx');
    if (request.mode === 'pick') {
      root.render(<ReferenceSurface>
        <ReferencePicker peer={peer} initial={request.initial && selectionAddress(request.initial, true)}
          context={typeof request.context === 'string' ? request.context : 'standalone'} />
      </ReferenceSurface>);
    } else if (request.mode === 'read') {
      const fixed = await readSelection(request.selection);
      root.render(<ReferenceSurface>
        <ReferenceReader peer={peer} selection={request.selection} fixed={fixed} follow={request.follow === true} />
      </ReferenceSurface>);
    } else throw Error();
  }
  await peer.request('reference.connected');
}

void start().catch(() => root.render(<p role="alert">{t('无法打开此引用，请检查来源和引用版本。')}</p>));
