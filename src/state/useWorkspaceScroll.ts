import { useLayoutEffect, useMemo, type RefObject } from 'react';
import type { ResearchReadingPane } from './researchReadingPanes.ts';
import { workspaceScrollHistory } from './workspaceScroll.ts';

interface WorkspaceScrollOptions {
  scope: string | null;
  shell: RefObject<HTMLElement | null>;
  pageKey?: string;
  sidebarPageKey?: string;
  panes: ResearchReadingPane[];
  primaryTarget?: object | null | false;
  readingTarget?: { paneId: string } | null;
  visible: boolean;
}

function trackScroll(element: HTMLElement, top: number | undefined, save: (value: number) => void) {
  let observer: ResizeObserver | undefined;
  let clamped: number | undefined;
  const stop = () => {
    observer?.disconnect();
    clamped = undefined;
  };
  // A note can be mounted before fonts, images and lazy blocks have settled.
  // Retry a clamped restoration until content fits or the reader takes over.
  if (top !== undefined) {
    const restore = () => {
      element.scrollTop = top;
      if (element.scrollTop + 1 >= top) stop();
      else clamped = element.scrollTop;
    };
    restore();
    if (clamped !== undefined && element.firstElementChild) {
      observer = new ResizeObserver(restore);
      observer.observe(element.firstElementChild);
      observer.observe(element);
    }
  }
  const capture = () => {
    if (!element.clientHeight || element.scrollTop === clamped) return;
    stop();
    save(element.scrollTop);
  };
  element.addEventListener('scroll', capture);
  return () => {
    stop();
    element.removeEventListener('scroll', capture);
  };
}

export function useWorkspaceScroll({ scope, shell, pageKey, sidebarPageKey, panes, primaryTarget, readingTarget, visible }: WorkspaceScrollOptions) {
  const history = useMemo(() => scope === null ? null : workspaceScrollHistory(scope), [scope]);
  const layout = JSON.stringify(panes.map(pane => [pane.id, pane.noteId]));
  const targetLayout = JSON.stringify(panes.map(pane => [pane.id, !!pane.blockId]));
  useLayoutEffect(() => {
    const root = shell.current;
    if (!root || !history || !visible || !pageKey) return;
    const cleanups: (() => void)[] = [];
    let timeout: number | undefined;
    const track = (element: HTMLElement, key: string, jump: boolean) => {
      const top = jump ? undefined : history.get(key) ?? 0;
      cleanups.push(trackScroll(element, top, value => {
        history.record(key, value);
        window.clearTimeout(timeout);
        timeout = window.setTimeout(history.flush, 200);
      }));
    };
    const details = root.querySelector<HTMLElement>('.research-image-workspace-details, .research-symbol-detail');
    if (details && pageKey) track(details, pageKey, false);
    if (sidebarPageKey) {
      const sidebars = root.querySelectorAll<HTMLElement>(
        '.research-notebook-sidebar > nav, .research-notebook-sidebar > .research-classified-list, .research-dictionary-sidebar .research-classified-list',
      );
      for (const sidebar of sidebars) {
        const owner = sidebar.closest<HTMLElement>('.research-notebook-sidebar, .research-dictionary-sidebar');
        const key = JSON.stringify(['sidebar', sidebarPageKey, owner?.id || owner?.className || sidebar.className]);
        track(sidebar, key, false);
      }
    }
    for (const pane of root.querySelectorAll<HTMLElement>('.research-workspace-pane > [data-reading-pane-id]')) {
      const element = pane.querySelector<HTMLElement>('.research-note-scroll');
      if (!element) continue;
      const { readingPaneId, readingNoteId } = pane.dataset;
      if (readingPaneId === 'primary') {
        const source = panes.find(item => item.id === 'primary');
        track(element, pageKey, !!primaryTarget || !!source?.blockId);
      }
      else {
        const key = JSON.stringify(['pane', readingPaneId, readingNoteId]);
        track(element, key, !!panes.find(item => item.id === readingPaneId)?.blockId || readingTarget?.paneId === readingPaneId || history.get(key) === undefined);
      }
    }
    window.addEventListener('pagehide', history.flush);
    return () => {
      cleanups.forEach(cleanup => cleanup());
      window.removeEventListener('pagehide', history.flush);
      window.clearTimeout(timeout);
      history.flush();
    };
  }, [history, shell, pageKey, sidebarPageKey, layout, targetLayout, panes, primaryTarget, readingTarget, visible]);
}
