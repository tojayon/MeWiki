import { useIndexedNotes } from "../state/useIndexedNotes.ts";
import { useLocale } from "../i18n/react.ts";
import { t } from "../i18n/locale.ts";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, FilterX, FolderTree, Tags, X } from "lucide-react";
import type { ResearchNotebookState } from "../domain/researchNotebook.ts";
import { defaultResearchNoteFilters, filterResearchNotes } from "../domain/researchNoteOrganization.ts";
import { buildResearchTagTree } from "../domain/researchTags.ts";
import { currentNoteLibrary, getNoteLibrary, inspectNoteTagRename, libraryFilters, renameResearchNoteTag, setLibraryFilters, type ResearchNoteLibrary } from "../domain/researchNoteLibraries.ts";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import ResearchClassifiedList from "./ResearchClassifiedList.tsx";
import { researchNoteChoice } from './researchChoices.ts';
import { isMeWikiManualNote } from "../domain/meWikiManual.ts";
import { ResearchNoteListTools } from "./ResearchNoteManagement.tsx";
import ResearchFolderTree from "./ResearchFolderTree.tsx";
import "./ResearchFolderTree.css";

import type { useNoteBrowseMode } from "./useNoteBrowseMode.ts";

function RenameNoteTagPopover({ state, library, path, trigger, onChange, onClose }: {
  state: ResearchNotebookState;
  library: ResearchNoteLibrary;
  path: string;
  trigger: HTMLButtonElement;
  onChange: (state: ResearchNotebookState) => void;
  onClose: () => void;
}) {
  useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef(trigger);
  const info = useMemo(() => inspectNoteTagRename(state.notes, library, path), [state.notes, library, path]);
  const [draft, setDraft] = useState(info.label);
  const error = info.error(draft);
  const section = library === "foundation" ? t("基础理论") : t("研究记录");
  const cancel = (focus = false) => {
    onClose();
    if (focus) trigger.focus({ preventScroll: true });
  };
  useFormulaPopover({ ref, triggerRef, side: "right", onCancel: cancel,
    getAnchor: () => (trigger.querySelector(".research-note-folder-label") ?? trigger).getBoundingClientRect() });
  useEffect(() => { ref.current?.querySelector("input")?.select(); }, []);
  return <div ref={ref} popover="manual" role="dialog" aria-label={t("重命名标签")}
    className="research-note-management-popover research-tag-rename-popover">
    <header>
      <strong>{t("重命名标签")}</strong>
      <button type="button" data-ui="icon-action" aria-label={t("取消")} title={t("取消")} onClick={() => cancel(true)}><X size={14} /></button>
    </header>
    <p>{section} · {path}</p>
    <form className="research-note-tag-form" onSubmit={event => {
      event.preventDefault();
      const next = renameResearchNoteTag(state, library, path, draft);
      if (next === state) return;
      const tree = trigger.closest(".research-note-tree");
      onChange(next);
      onClose();
      const target = (info.parent + draft.trim()).toLocaleLowerCase();
      requestAnimationFrame(() => {
        const folder = Array.from(tree?.querySelectorAll<HTMLElement>("[data-tag-path]") ?? [])
          .find(branch => branch.dataset.tagPath?.toLocaleLowerCase() === target);
        folder?.querySelector<HTMLButtonElement>(".research-note-folder")?.focus({ preventScroll: true });
      });
    }}>
      <input aria-label={t("新标签名称")} value={draft} aria-invalid={!!error}
        onChange={event => setDraft(event.currentTarget.value)} />
      <button type="submit" className="research-small-button" aria-label={t("保存标签名称")} title={t("保存标签名称")}
        disabled={!!error || draft.trim() === info.label}><Check size={15} />{t("保存")}</button>
    </form>
    {error ? <p role="alert">{t(error)}</p> : <p>{t`将更新此标签及子标签下的 ${info.count} 篇笔记。`}</p>}
  </div>;
}

export default function ResearchNoteTree({ state, library = currentNoteLibrary(state), browse, onCreateNote, onChange, onOpenNote }: {
  state: ResearchNotebookState;
  library?: ResearchNoteLibrary;
  browse: ReturnType<typeof useNoteBrowseMode>;
  onCreateNote: (folderId?: string) => void;
  onChange: (state: ResearchNotebookState) => void;
  onOpenNote: (id: string) => void;
}) {
  const locale = useLocale();
  const [rename, setRename] = useState<{ path: string; trigger: HTMLButtonElement } | null>(null);
  const filters = libraryFilters(state, library);
  const foldingItems = useMemo(() => state.notes.filter(note => !isMeWikiManualNote(note)), [state.notes]);
  const query = filters.query.trim();
  const index = useIndexedNotes("search",query,state.notes);
  const choices = useMemo(() => {
    const visible = state.notes.filter(note => getNoteLibrary(note) === library && !isMeWikiManualNote(note));
    return filterResearchNotes(visible,{...filters,query:""}).filter(note => !query ||
      (index.match(note) ?? filterResearchNotes([note],filters).length > 0))
      .map(note => researchNoteChoice(note,{},locale));
  },[state.notes,library,filters,query,locale,index]);
  const branches = useMemo(() => browse.folders ? [] : buildResearchTagTree(choices, filters.tag), [choices, filters.tag, browse.folders]);
  const active = foldingItems.find(note => note.id === state.activeNoteId && getNoteLibrary(note) === library);
  const tools = (actions?: ReactNode) => <ResearchNoteListTools state={state} library={library} onChange={onChange}
    onCreateNote={() => onCreateNote(browse.folders ? active?.folderId : undefined)}>
    <div className="research-folder-tools">
      <button type="button" data-ui="icon-action" aria-label={t("目录视图")} title={t("目录视图")}
        aria-pressed={browse.folders} onClick={() => browse.select(true)}><FolderTree size={16} /></button>
      <button type="button" data-ui="icon-action" aria-label={t("标签视图")} title={t("标签视图")}
        aria-pressed={!browse.folders} onClick={() => browse.select(false)}><Tags size={15} /></button>
      {actions}
    </div>
  </ResearchNoteListTools>;
  const empty = index.error ? <p role="alert">{index.error}</p> : index.pending ? <p role="status">{t("正在读取本地资料库…")}</p> : <div className="research-note-no-results"><p>{t("没有符合条件的笔记")}</p>
      <button data-ui="icon-action" className="research-small-button" onClick={() => onChange(setLibraryFilters(state, { ...defaultResearchNoteFilters }, library))} aria-label={t("清除筛选")} title={t("清除筛选")}><FilterX size={15} /></button>
    </div>;
  if (browse.folders) return <ResearchFolderTree state={state} library={library} choices={choices} active={active} tools={tools}
    storageKey={browse.key + ':folds'} onCreateNote={onCreateNote} onChange={onChange} onOpenNote={onOpenNote} empty={empty} />;
  return <>{tools()}<ResearchClassifiedList choices={choices} branches={branches} foldingItems={foldingItems} selectedId={state.activeNoteId} activeTags={active?.tags} navigation
    onRenameTag={(path, trigger) => setRename({ path, trigger })}
    filtering={!!filters.query.trim() || filters.status !== "all" || !!filters.tag}
    filterKey={JSON.stringify([filters.query.trim().toLocaleLowerCase(), filters.status, filters.tag.toLocaleLowerCase()])}
    storageKey="mewiki:research-note-tree-folds" label={t("筛选后的研究笔记")}
    onSelect={choice => onOpenNote(choice.id)}
    empty={empty} />
    {rename && <RenameNoteTagPopover key={rename.path} {...rename} state={state} library={library}
      onChange={onChange} onClose={() => setRename(null)} />}
  </>;
}
