import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { DeleteConfirmationProvider } from '../components/DeleteConfirmation.tsx';
import type { MessagePeer } from '../../public/integration/mewiki-host.js';
import { localizeError, t } from '../i18n/locale.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { resolveNoteEmbed } from '../domain/researchNoteEmbed.ts';
import { findResearchBlock, flattenResearchBlocks } from '../domain/researchBlockTree.ts';
import { resolveSymbolEntry } from '../domain/researchDictionary.ts';
import { Formula } from '../components/Formula.tsx';
import ResearchMathText from '../components/ResearchMathText.tsx';
import { ResearchNoteLinkContext } from '../components/ResearchNoteLinkContext.ts';
import { ResearchReferenceBlocks } from '../components/ResearchReadOnlyContent.tsx';
import { ResearchNoteContentPicker } from '../components/ResearchNoteEmbedPicker.tsx';
import { ResearchContentLibraryContext } from '../state/ResearchContentLibraryContext.ts';
import { selectLibrary, type LibraryProfile } from '../state/researchLibraryCatalog.ts';
import { ResearchLibraryClient, type LibraryLocation } from '../state/researchLibraryClient.ts';
import { noteDestinationUrl } from '../state/noteNavigation.ts';
import { freezeSelection, readSelection, selectionAddress, selectionChanges, type NativeSelection, type SelectionAddress, type SelectionResult } from './referenceSelection.ts';
import '../components/ResearchNotebook.css';
import '../components/ResearchNoteLinks.css';
import '../components/WorkspaceModal.css';
import '../ui-controls.css';
import '../ui-surfaces.css';
import './ReferenceSurface.css';

const client = (id: string) => new ResearchLibraryClient(fetch.bind(window), id);
const message = (reason: unknown) => localizeError(reason instanceof Error ? reason.message : t('来源资料库不可用。'));

// Native containers (including read-only tabs) share this context with the
// main reader. Mount only their UI dependencies, never the editable workspace.
export class ReferenceSurface extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <div className="reference-empty" role="alert">{t('无法打开此引用，请检查来源和引用版本。')}</div>;
    return <DeleteConfirmationProvider>{this.props.children}</DeleteConfirmationProvider>;
  }
}

export function ReferencePicker({ peer, initial, context }: {
  peer: MessagePeer; initial?: SelectionAddress; context: string;
}) {
  const [profiles, setProfiles] = useState<LibraryProfile[]>([]);
  const [libraryId, setLibrary] = useState('');
  const [location, setLocation] = useState<LibraryLocation>();
  const [link, setLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [issue, setIssue] = useState('');
  const close = () => { void peer.request('reference.cancel').catch(() => {}); };
  useEffect(() => {
    const abort = new AbortController();
    void new ResearchLibraryClient().catalog(abort.signal).then(catalog => {
      if (abort.signal.aborted) return;
      const saved = catalog.libraries.filter(profile => profile.directory);
      setProfiles(saved);
      if (!saved.length) throw Error(t('请先在觅维中连接并保存资料库。'));
      const id = selectLibrary(catalog, { context, explicit: initial?.libraryId });
      if (initial && !saved.some(item => item.id === id)) throw Error(t('来源资料库不可用。'));
      setLibrary(saved.some(item => item.id === id) ? id : saved[0].id);
    }).catch(reason => { if (!abort.signal.aborted) setError(message(reason)); });
    return () => abort.abort();
  }, [context, initial]);
  useEffect(() => {
    if (!libraryId) return;
    let active = true;
    void client(libraryId).read().then(value => {
      if (!active) return;
      if (!value.file) throw Error(t('来源资料库不可用。'));
      setLocation(value);
    }).catch(reason => { if (active) setError(message(reason)); });
    return () => { active = false; };
  }, [libraryId]);
  const chooser = <select aria-label={t('来源资料库')} disabled={busy} value={libraryId}
    onChange={event => { setIssue(''); setError(''); setLocation(undefined); setLibrary(event.target.value); }}>
    {!libraryId && <option disabled value="">{t('选择资料库')}</option>}
    {profiles.map(profile => <option value={profile.id} key={profile.id}>{profile.name}</option>)}
  </select>;
  const state = location?.file?.notebook;
  if (!state) return <section className="reference-empty">
    {!!profiles.length && chooser}
    {error ? <p role="alert">{error}</p> : <p>{t('正在读取资料库…')}</p>}
    <button type="button" onClick={close}>{t('取消')}</button>
  </section>;
  async function select(noteId: string, blockIds: string[]) {
    if (!state || busy) return;
    setBusy(true);
    setIssue('');
    try {
      const address = selectionAddress({ libraryId, noteId, blockIds }, link);
      const result: SelectionResult = link ? { kind: 'link', address } : { kind: 'content', selection: await freezeSelection(state, address) };
      await peer.request('reference.select', result);
    } catch (reason) { setIssue(message(reason)); }
    finally { setBusy(false); }
  }
  const previous = initial?.libraryId === libraryId ? initial : undefined;
  const original = previous && state.notes.find(note => note.id === previous.noteId);
  const missing = new Set(previous?.blockIds.filter(id => !original || !findResearchBlock(original.blocks,id)));
  return <ResearchContentLibraryContext.Provider value={{ notebook: state, directory: location.directory, status: 'saved', busy: false }}>
    <ResearchNoteContentPicker key={libraryId} state={state} title={t('引用笔记内容')} testId="reference-picker"
      initial={previous && { sourceNoteId: previous.noteId, blockIds: previous.blockIds }}
      validateSelection={selection => {
        if (selection.blockIds.length > 40) return t('请选择同一篇笔记中不超过 40 个内容块。');
        if (!previous || selection.sourceNoteId !== previous.noteId) return null;
        return selection.blockIds.some(id => missing.has(id))
          ? t('所选内容已删除，取消勾选后可保存新范围。') : null;
      }}
      allowNote={link} pending={busy} actionLabel={link ? t('插入链接') : t('插入引用')}
      toolbar={<>{chooser}<label className="reference-link-option"><input type="checkbox" checked={link} disabled={busy}
        onChange={event => { setIssue(''); setLink(event.target.checked); }} />{t('仅链接')}</label></>}
      notice={<div className="reference-notice">{issue ? <span role="alert">{issue}</span> :
        link ? t('不勾选内容块时，仅插入笔记链接。') : t('插入后，所选内容及其引用的推导、词条和文献信息会随外部文档保存。')}</div>}
      onSelect={selection => void select(selection.sourceNoteId, selection.blockIds)} onClose={close} />
  </ResearchContentLibraryContext.Provider>;
}

function Changes({ fixed, current, compare }: { fixed: ResearchNotebookState; current: ResearchNotebookState; compare: boolean }) {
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

function NativeContent({ state, address }: { state: ResearchNotebookState; address: SelectionAddress }) {
  const source = resolveNoteEmbed(state.notes, { sourceNoteId: address.noteId, blockIds: address.blockIds });
  const open = (noteId: string, blockId?: string) => {
    window.open(noteDestinationUrl(location.origin, { libraryId: address.libraryId, noteId, blockId }), '_blank', 'noopener,noreferrer');
  };
  const refs = state.notes.flatMap(note => flattenResearchBlocks(note.blocks)
    .flatMap(block => block.type === 'formula' ? block.derivationReferences ?? [] : []));
  const derivations = [...new Map(refs.map(ref => [JSON.stringify([ref.sourceNoteId, ref.blockIds]), ref])).values()];
  return <ResearchContentLibraryContext.Provider value={{ notebook: state, directory: null, status: 'browser', busy: false }}>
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
  </ResearchContentLibraryContext.Provider>;
}

export function ReferenceReader({ peer, selection, fixed, follow }: {
  peer: MessagePeer; selection: NativeSelection; fixed: ResearchNotebookState; follow: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  const [current, setCurrent] = useState<ResearchNotebookState>();
  const [mode, setMode] = useState<'fixed' | 'live' | 'compare'>(follow ? 'live' : 'fixed');
  const pending = useRef<AbortController | null>(null);
  const check = useCallback(async () => {
    pending.current?.abort();
    const controller = pending.current = new AbortController();
    let next: ResearchNotebookState | undefined;
    let status = 'unavailable';
    try {
      const candidate = await client(selection.libraryId).selection(selection, controller.signal);
      if (candidate.digest !== selection.digest) {
        next = await readSelection(candidate);
        status = 'changed';
      } else status = 'current';
    } catch { /* The archived content remains available even after the library is removed. */ }
    if (controller.signal.aborted) return;
    setCurrent(next);
    if (!next) setMode(follow ? 'live' : 'fixed');
    void peer.request('reference.state', status).catch(() => {});
  }, [peer, selection, follow]);
  useEffect(() => {
    void check();
    const unregister = peer.handle('reference.refresh', check);
    const visible = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', visible);
    return () => { pending.current?.abort(); unregister(); document.removeEventListener('visibilitychange', visible); };
  }, [peer, check]);
  useEffect(() => {
    let height = -1;
    const observer = new ResizeObserver(() => {
      const size = Math.ceil(root.current!.getBoundingClientRect().height);
      if (size !== height) {
        height = size;
        void peer.request('reference.resize', size).catch(() => {});
      }
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, [peer]);
  const saved = follow ? t('上次选取') : t('固定版');
  return <main className="reference-reader" ref={root}>
    {current && <nav aria-label={t('引用版本')}>
      <button type="button" aria-pressed={mode === 'fixed'} onClick={() => setMode('fixed')}>{saved}</button>
      <button type="button" aria-pressed={mode === 'live'} onClick={() => setMode('live')}>{t('当前原文')}</button>
      <button type="button" aria-pressed={mode === 'compare'} onClick={() => setMode('compare')}>{t('版本对照')}</button>
    </nav>}
    {current && <Changes fixed={fixed} current={current} compare={mode === 'compare'} />}
    {(!current || mode !== 'live') && <section>
      {current && mode === 'compare' && <strong>{saved} · {selection.title}</strong>}
      <NativeContent state={fixed} address={selection} />
    </section>}
    {current && mode !== 'fixed' && <section>
      {(mode === 'compare' || current.notes[0].title !== selection.title) && <strong>{t('当前原文')} · {current.notes[0].title}</strong>}
      <NativeContent state={current} address={selection} />
    </section>}
  </main>;
}
