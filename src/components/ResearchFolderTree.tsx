import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Ellipsis, Folder, FolderOpen, Inbox, FolderInput, FolderPlus, ListChecks, LocateFixed, FolderSync, X } from "lucide-react";
import { useLocale } from "../i18n/react.ts";
import { t, localizeError } from "../i18n/locale.ts";
import { moveFolder, moveNotes, orderedFolders, orderedNotes } from "../domain/researchFolders.ts";
import { libraryFilters, setLibraryFilters, type ResearchNoteLibrary } from "../domain/researchNoteLibraries.ts";
import type { ResearchNote, ResearchNotebookState } from "../domain/researchNotebook.ts";
import { ResearchChoiceContent } from "./ResearchClassifiedList.tsx";
import type { ResearchChoice } from "./researchChoices.ts";
import { ResearchTagTreeToolbarContext } from "./ResearchTagTreeToolbarContext.ts";
import ResearchFolderDialog from "./ResearchFolderDialog.tsx";
import { folderGrid, type FolderBranch, type FolderDialog, type FolderTarget } from "./researchFolderGrid.ts";

interface Props {
  state: ResearchNotebookState;
  library: ResearchNoteLibrary;
  storageKey: string;
  active?: ResearchNote;
  choices: ResearchChoice[];
  empty: ReactNode;
  tools: (actions: ReactNode) => ReactNode;
  onCreateNote: (folderId?: string) => void;
  onOpenNote: (id: string) => void;
  onChange: (state: ResearchNotebookState) => void;
}

function readFolds(key: string) {
  try {
    const values = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(values)) return new Set<string>(values.filter(id => typeof id === "string"));
  } catch { /* Keep navigation available without browser storage. */ }
  return new Set<string>();
}

function dropZone(event: DragEvent<HTMLElement>, item: FolderTarget, isFolder: boolean) {
  if (isFolder && "notes" in item) return "inside";
  const rect = event.currentTarget.getBoundingClientRect();
  const fraction = (event.clientY - rect.top) / rect.height;
  return isFolder && fraction >= 0.24 && fraction <= 0.76 ? "inside" : fraction < .5 ? "before" : "after";
}

export default function ResearchFolderTree({ state, library, storageKey, active, choices, empty, tools, onCreateNote, onOpenNote, onChange }: Props) {
  useLocale();
  const treeId = useId();
  const toolbar = useContext(ResearchTagTreeToolbarContext)?.target;
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<FolderTarget | null>(null);
  const dropMark = useRef<HTMLElement | null>(null);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<FolderDialog | null>(null);
  const [selection, setSelection] = useState<string[] | null>(null);
  const filters = libraryFilters(state, library);
  const filtering = !!filters.query.trim() || filters.status !== "all" || !!filters.tag;
  const unfiled = t("未归档");
  const grid = useMemo(() => folderGrid(state.folders, library, choices, filtering, unfiled), [state.folders, library, choices, filtering, unfiled]);
  const [saved, setSaved] = useState(() => readFolds(storageKey));
  const [temporary, setTemporary] = useState(new Set<string>());
  const closed = filtering ? temporary : saved;
  const setClosed = filtering ? setTemporary : setSaved;
  const [locate, setLocate] = useState<FolderTarget | null>(null);
  const filterKey = JSON.stringify([filters.query, filters.status, filters.tag]);
  const [lastFilter, setLastFilter] = useState(filterKey);
  const [previous, setPrevious] = useState(active?.id);
  if (previous !== active?.id) {
    setPrevious(active?.id);
    if (active) setLocate({ notes: [active.id] });
  }
  if (lastFilter !== filterKey) {
    setLastFilter(filterKey);
    setTemporary(new Set());
    setSelection(null);
  }
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify([...saved])); }
    catch { /* Continue with the current session. */ }
  }, [saved, storageKey]);
  if (locate) {
    const group = "folder" in locate ? locate.folder : state.notes.find(n => n.id === locate.notes[0])?.folderId ?? "";
    const parents = grid.ancestors(group);
    if (parents.some(key => closed.has(key))) {
      setClosed(new Set([...closed].filter(key => !parents.includes(key))));
    }
  }
  useLayoutEffect(() => {
    if (!locate) return;
    const folder = "folder" in locate;
    const id = folder ? locate.folder : locate.notes[0];
    const buttons = root.current?.querySelectorAll<HTMLButtonElement>(folder ? "[data-folder-id]" : "[data-note-id]");
    const button = Array.from(buttons ?? []).find(b => (folder ? b.dataset.folderId : b.dataset.noteId) === id);
    const frame = requestAnimationFrame(() => {
      button?.scrollIntoView({ block: "nearest", inline: "nearest" });
      setLocate(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [locate]);
  const commit = (next: ResearchNotebookState, target?: FolderTarget) => {
    setDialog(null);
    setError("");
    setSelection(null);
    if (target) setLocate(target);
    if (next !== state) onChange(filtering && target && "folder" in target ? setLibraryFilters(next, undefined, library) : next);
  };
  const changeFold = (id: string) => {
    const next = new Set(closed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setClosed(next);
  };
  const expanded = grid.visible.some(branch => !closed.has(branch.id));
  const toggleLabel = expanded ? t("全部折叠目录") : t("全部展开目录");
  const open = (trigger: HTMLButtonElement, action: FolderDialog["action"], target: FolderTarget = { folder: "" }) => {
    setDialog({ trigger, action, target });
    setError("");
  };
  const mark = (element?: HTMLElement, zone?: string) => {
    if (dropMark.current) delete dropMark.current.dataset.drop;
    dropMark.current = element ?? null;
    if (element) element.dataset.drop = zone;
  };
  const dragProps = (target: FolderTarget, destination: FolderBranch) => {
    const isFolder = "folder" in target;
    return {
      draggable: !isFolder || !!destination.id,
      onDragStart(event: DragEvent<HTMLButtonElement>) {
        drag.current = target;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-mewiki-filing", "move");
      },
      onDragEnd() { drag.current = null; mark(); },
      onDragLeave(event: DragEvent<HTMLButtonElement>) {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) mark();
      },
      onDragOver(event: DragEvent<HTMLButtonElement>) {
        const item = drag.current;
        if (!item || ("folder" in item && (!isFolder || !destination.id || item.folder === destination.id))) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        mark(event.currentTarget, dropZone(event, item, isFolder));
      },
      onDrop(event: DragEvent<HTMLButtonElement>) {
        const item = drag.current;
        if (!item) return;
        event.preventDefault();
        drag.current = null;
        mark();
        const zone = dropZone(event, item, isFolder);
        try {
          if ("folder" in item) {
            if (!isFolder || !destination.id || destination.id === item.folder) return;
            const siblings = orderedFolders(state, library, destination.parentId);
            const i = siblings.findIndex(f => f.id === destination.id);
            const before = zone === "inside" ? undefined : siblings[i + Number(zone === "after")]?.id;
            commit(moveFolder(state, library, item.folder, zone === "inside" ? destination.id : destination.parentId, before), item);
          } else {
            const to = destination.id || null;
            let before: string | undefined;
            if (!isFolder) {
              const siblings = orderedNotes(state, library, to);
              const i = siblings.findIndex(n => n.id === target.notes[0]);
              before = siblings[i + Number(zone === "after")]?.id;
            }
            commit(moveNotes(state, library, item.notes, to, before), item);
          }
        } catch (err) { setError(localizeError((err as Error).message)); }
      },
    };
  };
  const actions = <>
    <span className="research-folder-gap" />
    <button type="button" data-ui="icon-action" title={t("新建目录")} aria-label={t("新建目录")}
      onClick={e => open(e.currentTarget, "create")}><FolderPlus size={16} /></button>
    <button type="button" data-ui="icon-action" title={t("从标签生成目录")} aria-label={t("从标签生成目录")}
      onClick={e => open(e.currentTarget, "import")}><FolderSync size={15} /></button>
    <button type="button" data-ui="icon-action" title={t("多选笔记")} aria-label={t("多选笔记")} aria-pressed={!!selection}
      onClick={() => setSelection(selection ? null : [])}><ListChecks size={16} /></button>
    {selection ? <button type="button" data-ui="icon-action" title={t("移动所选笔记")} aria-label={t`移动所选笔记（${selection.length}）`}
      disabled={!selection.length} onClick={e => open(e.currentTarget, "move", { notes: selection })}><FolderInput size={16} />{selection.length}</button>
      : <button type="button" data-ui="icon-action" title={t("定位当前笔记")} aria-label={t("定位当前笔记")} disabled={!active}
        onClick={() => {
          if (active) setLocate({ notes: [active.id] });
          if (filtering) onChange(setLibraryFilters(state, undefined, library));
        }}><LocateFixed size={16} /></button>}
  </>;
  const renderNote = (branch: FolderBranch, choice: ResearchChoice) => {
    const checked = selection?.includes(choice.id);
    const target = { notes: checked && selection ? selection : [choice.id] };
    return <li className="research-file-row" key={choice.id}>
      <button type="button" className="research-note-item" data-research-choice="" data-note-id={choice.id} data-choice-id={choice.id}
        aria-current={choice.id === state.activeNoteId ? "page" : undefined} aria-pressed={checked}
        title={choice.label} aria-label={choice.label} {...dragProps(target, branch)}
        onContextMenu={event => { event.preventDefault(); open(event.currentTarget, "menu", target); }}
        onClick={event => {
          if (selection || event.ctrlKey || event.metaKey) {
            event.stopPropagation();
            setSelection(checked ? selection!.filter(id => id !== choice.id) : [...(selection ?? []), choice.id]);
          } else onOpenNote(choice.id);
        }}>
        <ResearchChoiceContent choice={choice} multiple={!!selection} checked={checked} />
      </button>
      {!selection && <button className="research-folder-more" type="button" title={t("移动笔记")} aria-label={t`整理笔记 ${choice.label}`}
        onClick={event => open(event.currentTarget, "menu", target)}><Ellipsis size={14} /></button>}
    </li>;
  };
  const renderBranch = (branch: FolderBranch, depth: number): ReactNode => {
    const { id, children, items, name, path } = branch;
    const target = { folder: id };
    const opened = !closed.has(id);
    const childId = treeId + "-" + encodeURIComponent(id);
    const Icon = !id ? Inbox : opened ? FolderOpen : Folder;
    return <li key={id} data-folder-path={path} style={{ "--folder-depth": depth } as CSSProperties}>
      <div className="research-file-row">
      <button type="button" className="research-folder-heading" data-folder-id={id}
        title={path} aria-expanded={opened} aria-controls={childId} aria-label={t`${opened ? t("收起") : t("展开")}目录 ${path}`}
        {...dragProps(target, branch)}
        onClick={() => changeFold(id)}
        onKeyDown={e => {
          if (id && e.key === "F2") { e.preventDefault(); e.stopPropagation(); open(e.currentTarget, "rename", target); }
        }}
        onContextMenu={e => { e.preventDefault(); open(e.currentTarget, "menu", target); }}>
        <ChevronRight className="research-folder-chevron" size={14} aria-hidden="true" />
        <Icon size={15} aria-hidden="true" />
        <span>{name}</span>
      </button>
      <button type="button" className="research-folder-more" title={t("目录操作")} aria-label={t`目录操作 ${path}`} aria-haspopup="dialog"
        onClick={e => open(e.currentTarget, "menu", target)}><Ellipsis size={14} /></button>
      </div>
      <ul className="research-folder-children" id={childId} hidden={!opened}>
        {opened && <>
          {children.map(child => renderBranch(child, depth + 1))}
          {items.map(choice => renderNote(branch, choice))}
        </>}
      </ul>
    </li>;
  };
  const depth = (branches: FolderBranch[]): number => branches.reduce((max, b) =>
    Math.max(max, closed.has(b.id) ? 1 : 1 + depth(b.children)), 0);
  return <>
    {tools(actions)}
    {toolbar && createPortal(<button type="button" className="research-category-toggle" data-ui="icon-action"
      aria-controls={treeId} aria-label={toggleLabel} title={toggleLabel} disabled={!grid.visible.length}
      onClick={() => setClosed(expanded ? new Set(grid.byId.keys()) : new Set())}>
      {expanded ? <ChevronsDownUp size={16} /> : <ChevronsUpDown size={16} />}</button>, toolbar)}
    {error && <div className="research-folder-error" role="alert">{error}
      <button type="button" aria-label={t("关闭")} onClick={() => setError("")}><X size={14}/></button></div>}
    <div className="research-classified-list research-folder-browser" ref={root} onKeyDown={e => {
      if (e.nativeEvent.isComposing || !(e.target instanceof HTMLButtonElement)) return;
      if (e.key === "Escape" && selection) { e.stopPropagation(); setSelection(null); return; }
      const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-folder-id],button[data-note-id]")];
      const index = buttons.indexOf(e.target);
      if (index === -1) return;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const forward = e.key === "ArrowRight";
        if (e.target.hasAttribute("data-folder-id") && e.target.getAttribute("aria-expanded") !== String(forward)) e.target.click();
        else if (forward && e.target.hasAttribute("data-folder-id")) e.target.closest("li")?.querySelector<HTMLElement>("ul button")?.focus();
        else if (!forward) e.target.closest(".research-folder-children")?.parentElement?.querySelector("button")?.focus();
        else return;
      } else if (["ArrowUp","ArrowDown","Home","End"].includes(e.key)) {
        buttons[e.key === "Home" ? 0 : e.key === "End" ? buttons.length-1 : index+(e.key === "ArrowUp" ? -1 : 1)]?.focus();
      } else return;
      e.preventDefault(); e.stopPropagation();
    }}>
      <nav id={treeId} aria-label={t("笔记目录")}>
        <ul className="research-folder-tree" style={{ "--folder-levels": Math.max(1,depth(grid.visible)) } as CSSProperties}>
          {grid.visible.map(branch => renderBranch(branch, 0))}
        </ul>
        {!grid.visible.length && empty}
      </nav>
    </div>
    {dialog && <ResearchFolderDialog state={state} library={library} grid={grid} dialog={dialog}
      close={() => setDialog(null)} createNote={onCreateNote} commit={commit} />}
  </>;
}
