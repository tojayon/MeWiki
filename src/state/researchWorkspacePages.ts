import { isDeferredNote } from "../domain/researchNoteCatalog.ts";
import { findResearchFormula, researchFormulaTitle } from '../domain/researchFormulaLinks.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { t } from '../i18n/locale.ts';

export type ResearchWorkspacePage =
  | { kind: 'note' | 'note-map' | 'symbol' | 'term' | 'map' | 'image'; id: string }
  | { kind: 'formula'; id: string; blockId: string };

export function workspacePageKey(page: ResearchWorkspacePage) {
  return JSON.stringify(page.kind === 'formula' ? [page.kind, page.id, page.blockId] : [page.kind, page.id]);
}

export function workspacePageTitle(state: ResearchNotebookState, page: ResearchWorkspacePage): string | undefined {
  switch (page.kind) {
    case 'note':
    case 'note-map': {
      const note = state.notes.find(item => item.id === page.id);
      if (!note) return;
      const title = note.title.trim() || t('未命名笔记');
      return page.kind === 'note-map' ? t`笔记地图 ${title}` : title;
    }
    case 'formula': {
      const owner = state.notes.find(item => item.id === page.id);
      if (owner && isDeferredNote(owner)) return owner.title || t("公式");
      const found = findResearchFormula(state, { noteId: page.id, formulaId: page.blockId });
      return found && researchFormulaTitle(found.formula, found.note, t('公式'));
    }
    case 'symbol':
      return state.symbols.find(item => item.id === page.id)?.name;
    case 'term':
      return state.terms?.find(item => item.id === page.id)?.name;
    case 'image':
      return state.imageLibrary?.find(item => item.assetId === page.id)?.name;
    case 'map': {
      const map = state.theoryMaps?.documents.find(item => item.id === page.id);
      return map?.kind === 'global' && map.title === '全局地图' ? t('全局地图') : map?.title;
    }
  }
}
