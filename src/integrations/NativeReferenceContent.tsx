import { resolveNoteEmbed } from '../domain/researchNoteEmbed.ts';
import { resolveSymbolEntry } from '../domain/researchDictionary.ts';
import { Formula } from '../components/Formula.tsx';
import ResearchMathText from '../components/ResearchMathText.tsx';
import { ResearchNoteLinkContext } from '../components/ResearchNoteLinkContext.ts';
import { ResearchReferenceBlocks } from '../components/ResearchReadOnlyContent.tsx';
import { noteDestinationUrl } from '../state/noteNavigation.ts';
import { t } from '../i18n/locale.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { flattenResearchBlocks } from '../domain/researchBlockTree.ts';
import { LibraryWorkspaceContext } from '../state/LibraryWorkspaceContext.ts';
import { ResearchContentLibraryContext } from '../state/ResearchContentLibraryContext.ts';
import { selectionChanges, type SelectionAddress } from './referenceSelection.ts';
import './NativeReferenceContent.css';

export function Changes({ fixed, current, compare }: { fixed: ResearchNotebookState; current: ResearchNotebookState; compare: boolean }) {
  const diff = selectionChanges(fixed, current);
  const labels = [
    diff.title && t('笔记标题'),
    diff.changedTypes.has('formula') && t('公式或条件'),
    (diff.changedTypes.has('paragraph') || diff.changedTypes.has('markdown') || diff.changedTypes.has('heading') || diff.changedTypes.has('list')) && t('正文'),
    diff.blocks && !diff.changedTypes.size && t('引用顺序'),
    [...diff.changedTypes].some(type => !['formula','paragraph','markdown','heading','list'].includes(type)) && t('内容块'),
    ...diff.dependencies.map(row => row.after?.title || row.before?.title || t('引用来源')),
    ...diff.symbols.map(row => t('符号') + ' · ' + (row.after ?? row.before)!.name),
    ...diff.terms.map(row => t('术语') + ' · ' + (row.after ?? row.before)!.name),
    ...diff.literature.map(row => row.after?.title || row.before?.title || t('文献')),
  ].filter(Boolean);
  const meanings = [...diff.symbols, ...diff.terms].filter(row => row.before?.meaning !== row.after?.meaning);
  return <div className="reference-changes">
    <span>{t('变更内容')}</span> {labels.join('、') || t('引用顺序')}
    {compare && meanings.map((row, index) => <div key={index}>
      <b>{(row.after ?? row.before)!.name}</b> {row.before?.meaning || '—'} → {row.after?.meaning || '—'}
    </div>)}
  </div>;
}

export function NativeContent({ state, address, onNavigate }: { state: ResearchNotebookState; address: SelectionAddress; onNavigate?: (noteId: string, blockId?: string) => void }) {
  const source = resolveNoteEmbed(state.notes, { sourceNoteId: address.noteId, blockIds: address.blockIds });
  const open = onNavigate ?? ((noteId: string, blockId?: string) => {
    window.open(noteDestinationUrl(location.origin, { libraryId: address.libraryId, noteId, blockId }), '_blank', 'noopener,noreferrer');
  });
  const refs = state.notes.flatMap(note => flattenResearchBlocks(note.blocks)
    .flatMap(block => block.type === 'formula' ? block.derivationReferences ?? [] : []));
  const derivations = [...new Map(refs.map(ref => [JSON.stringify([ref.sourceNoteId, ref.blockIds]), ref])).values()];
  return <LibraryWorkspaceContext.Provider value={null}>
    <ResearchContentLibraryContext.Provider value={{ notebook: state, directory: null, status: 'browser', busy: false }}>
    <div className="reference-content is-readonly">
      <ResearchReferenceBlocks source={source} state={state} error={null} onOpenNote={open} />
      {derivations.map((ref, index) => <details key={index} className="reference-basis">
        <summary>{t('推导依据')} · {ref.title}</summary>
        <ResearchReferenceBlocks source={resolveNoteEmbed(state.notes, ref)} state={state} error={null} onOpenNote={open} />
      </details>)}
      {!!(state.symbols.length || state.terms?.length) && <details className="reference-glossary">
        <summary>{t('符号与术语')}</summary>
        <ResearchNoteLinkContext.Provider value={{ state, notes: state.notes, symbols: state.symbols, terms: state.terms ?? [], sourceNoteId: address.noteId, openNote: open }}>
          <dl>
            {state.symbols.map(entry => <div key={entry.id}>
              <dt><Formula tex={resolveSymbolEntry(entry, Object.fromEntries(entry.slots.map(slot => [slot.key, slot.defaultValue]))).tex} /> {entry.name}</dt>
              <dd><ResearchMathText text={entry.meaning} /></dd>
            </div>)}
            {state.terms?.map(entry => <div key={'term-' + entry.id}>
              <dt>{entry.name}</dt><dd><ResearchMathText text={entry.meaning} /></dd>
            </div>)}
          </dl>
        </ResearchNoteLinkContext.Provider>
      </details>}
    </div>
    </ResearchContentLibraryContext.Provider>
  </LibraryWorkspaceContext.Provider>;
}
