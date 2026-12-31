import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Check, FilePlus2, FolderInput, FolderPlus, Pencil, Trash2, X, type LucideIcon } from 'lucide-react';
import { localizeError, t } from '../i18n/locale.ts';
import { useLocale } from '../i18n/react.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import type { ResearchNoteLibrary } from '../domain/researchNoteLibraries.ts';
import { createFolder, deleteFolder, moveFolder, moveNotes, orderedFolders, orderedNotes, renameFolder } from '../domain/researchFolders.ts';
import { fileNotesByTag, folderImportRows } from '../domain/researchFolderImport.ts';
import { getResearchTagTree } from '../domain/researchTags.ts';
import type { FolderDialog, FolderGrid, FolderTarget } from './researchFolderGrid.ts';
import { useFormulaPopover } from './useFormulaPopover.ts';

interface Props {
  state: ResearchNotebookState;
  library: ResearchNoteLibrary;
  grid: FolderGrid;
  dialog: FolderDialog;
  close: () => void;
  createNote: (id?: string) => void;
  commit: (next: ResearchNotebookState, reveal?: FolderTarget) => void;
}

function TagPreview({ state, library, commit, run }: Pick<Props, 'state' | 'library' | 'commit'> & { run: (fn: () => void) => void }) {
  const tags = useMemo(() => getResearchTagTree(orderedNotes(state, library, null)), [state, library]);
  const [tag, setTag] = useState("");
  const [overrides, setOverrides] = useState(new Map<string, string>());
  const rows = useMemo(() => folderImportRows(state, library, tag), [state, library, tag]);
  const choices = new Map<string, string>();
  for (const { note, paths } of rows) {
    const path = overrides.get(note.id) ?? (paths.length === 1 ? paths[0] : "");
    if (path && paths.includes(path)) choices.set(note.id, path);
  }
  if (!tags.length) return <p>{t("没有带标签的未归档笔记。")}</p>;
  return <>
    <label>{t("标签范围")}
      <select value={tag} onChange={event => { setTag(event.target.value); setOverrides(new Map()); }}>
        <option value="">{t("全部标签")}</option>
        {tags.map(item => <option key={item.path} value={item.path}>{item.path}</option>)}
      </select>
    </label>
    <div className="research-folder-preview">
      {rows.map(({ note, paths }) => <label key={note.id}>
        <span>{note.title || t("未命名笔记")}</span>
        <select value={choices.get(note.id) ?? ""} onChange={event => setOverrides(new Map(overrides).set(note.id, event.target.value))}>
          <option value="">{t("暂不归档")}</option>
          {paths.map(path => <option value={path} key={path}>{path}</option>)}
        </select>
      </label>)}
    </div>
    <button className="research-small-button" type="button" disabled={!choices.size}
      onClick={() => run(() => commit(fileNotesByTag(state, library, tag, choices)))}>
      <Check size={14} />{t`归档 ${choices.size} 篇笔记`}
    </button>
  </>;
}

export default function ResearchFolderDialog({ state, library, grid, dialog, close, createNote, commit }: Props) {
  useLocale();
  const { target, trigger } = dialog;
  const ref = useRef<HTMLDivElement>(null);
  const anchor = useRef(trigger);
  const [action, setAction] = useState(dialog.action);
  const [error, setError] = useState("");
  const folder = "folder" in target ? grid.byId.get(target.folder) : undefined;
  const ids = "notes" in target ? target.notes : [];
  const first = state.notes.find(note => note.id === ids[0]);
  const parent = (folder ? folder.parentId : first?.folderId) ?? null;
  const [destination, setDestination] = useState(parent ?? "");
  const [name, setName] = useState("");
  const cancel = (restore?: boolean) => {
    close();
    if (restore) trigger.focus({ preventScroll: true });
  };
  useFormulaPopover({ ref, triggerRef: anchor, side: "right", onCancel: cancel,
    getAnchor: () => trigger.getBoundingClientRect() });
  useEffect(() => {
    const input = ref.current?.querySelector("input");
    (input ?? ref.current?.querySelector<HTMLElement>("select, .research-folder-menu button:not(:disabled), header button"))?.focus({ preventScroll: true });
    input?.select();
  }, [action]);
  const run = (operation: () => void) => {
    try { operation(); }
    catch (err) { setError(localizeError((err as Error).message)); }
  };
  const title = {
    menu: folder?.path ?? (ids.length === 1 ? first?.title || t("未命名笔记") : t`已选 ${ids.length} 篇笔记`),
    create: folder?.id ? t("新建子目录") : t("新建目录"),
    rename: t("重命名目录"), delete: t("删除目录"), move: folder ? t("移动目录") : t("移动笔记"),
    import: t("从标签生成目录"),
  }[action];
  const change = (next: FolderDialog["action"]) => {
    setError(""); setAction(next);
    if (next === "rename") setName(folder?.name ?? "");
  };
  const menuItem = (Icon: LucideIcon, label: string, fn: () => void, disabled = false) =>
    <button type="button" disabled={disabled} onClick={() => run(fn)}><Icon size={15} />{label}</button>;
  const move = (to: string | null, before?: string) => {
    const next = folder ? moveFolder(state, library, folder.id, to, before) : moveNotes(state, library, ids, to, before);
    commit(next, target);
  };
  function menu() {
    const siblings = folder ? orderedFolders(state, library, parent) : orderedNotes(state, library, parent);
    const i = siblings.findIndex(item => item.id === (folder?.id ?? ids[0]));
    return <div className="research-folder-menu">
      {folder && menuItem(FilePlus2, t("新建笔记"), () => { close(); createNote(folder.id || undefined); })}
      {folder?.id && <>
        {menuItem(FolderPlus, t("新建子目录"), () => change("create"))}
        {menuItem(Pencil, t("重命名目录"), () => change("rename"))}
      </>}
      {(!folder || folder.id) && <>
        {menuItem(FolderInput, folder ? t("移动目录") : t("移动笔记"), () => change("move"))}
        {ids.length <= 1 && <>
          {menuItem(ArrowUp, t("上移"), () => move(parent, siblings[i - 1].id), i <= 0)}
          {menuItem(ArrowDown, t("下移"), () => move(parent, siblings[i + 2]?.id), i < 0 || i === siblings.length - 1)}
        </>}
      </>}
      {folder?.id && menuItem(Trash2, t("删除目录"), () => change("delete"))}
    </div>;
  }
  function body(): ReactNode {
    if (action === "import") return <TagPreview state={state} library={library} commit={commit} run={run} />;
    if (("folder" in target && !folder) || ("notes" in target && !first)) return <p role="alert">{t("目标位置已改变，请重新选择。")}</p>;
    if (action === "menu") return menu();
    if (action === "delete" && folder) return <>
      <p>{t`删除「${folder.path}」后，子目录和笔记会移至上一级，根目录下的笔记会转入未归档。`}</p>
      <button type="button" className="research-small-button" onClick={() => run(() => commit(deleteFolder(state, library, folder.id), { folder: parent ?? "" }))}>
        <Trash2 size={14} />{t("确认删除目录")}</button>
    </>;
    if (action === "move") return <>
      <label>{t("目标目录")}
        <select value={destination} onChange={event => setDestination(event.target.value)}>
          <option value="">{folder ? t("顶层") : t("未归档")}</option>
          {grid.ordered.filter(item => item.id && (!folder || !grid.ancestors(item.id).includes(folder.id)))
            .map(item => <option key={item.id} value={item.id}>{item.path}</option>)}
        </select>
      </label>
      <button type="button" className="research-small-button" onClick={() => run(() => move(destination || null))}>
        <FolderInput size={14} />{t("确认移动")}</button>
    </>;
    return <form className="research-note-tag-form" onSubmit={event => {
      event.preventDefault();
      run(() => {
        if (action === "rename" && folder) commit(renameFolder(state, library, folder.id, name), target);
        else {
          const result = createFolder(state, library, folder?.id || null, name);
          commit(result.state, { folder: result.folder.id });
        }
      });
    }}>
      <input aria-label={t("目录名称")} value={name} placeholder={t("目录名称")} onChange={e => { setName(e.target.value); setError(""); }} />
      <button type="submit" className="research-small-button" disabled={!name.trim()}><Check size={14} />{t("保存")}</button>
    </form>;
  }
  return <div ref={ref} className="research-note-management-popover research-folder-dialog" data-action={action}
    popover="manual" role="dialog" aria-label={title}>
    <header><strong>{title}</strong><button type="button" aria-label={t("取消")} onClick={() => cancel(true)}><X size={15}/></button></header>
    {body()}
    {error && <p role="alert">{error}</p>}
  </div>;
}
