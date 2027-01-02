import SettingsPage from "./SettingsPage.tsx";
import AiWorkspace, { type AiComposerAttachment } from './AiWorkspace.tsx';
import AiFloatingPanel, { type AiPanelActivation } from './AiFloatingPanel.tsx';
import AiFloatingLauncher from './AiFloatingLauncher.tsx';
import type { AiSession } from '../ai/session.ts';
import AiSelectionToolbar from './AiSelectionToolbar.tsx';
import type { AiTextSelection } from '../ai/textSelection.ts';
import { aiBlockReference } from '../ai/references.ts';
import { closeSettings, openSettings } from "../state/settingsNavigation.ts";
import { useSettingsNavigation } from "../state/useSettingsNavigation.ts";
import { useLocale } from "../i18n/react.ts";
import {t, localizeError, getLocale as interfaceLocale } from "../i18n/locale.ts";
import { createGraphDiagram } from "../domain/researchDiagram.ts";
import ResearchRichBlock from "./ResearchRichBlock.tsx";
import ResearchNoteEmbed from './ResearchNoteEmbed.tsx';
import ResearchNoteEmbedPicker from './ResearchNoteEmbedPicker.tsx';
import { blockContentReferences, noteEmbedSelectionError, type ResearchNoteEmbedBlock } from '../domain/researchNoteEmbed.ts';
import { researchBlockClipboardMarkdown } from '../domain/researchBlockClipboard.ts';
import { cloneResearchBlock } from '../domain/researchBlockCopy.ts';
import { researchExampleTabStorageKey } from '../domain/researchExamples.ts';
import ExternalContentCard from "../integrations/ExternalContentCard.tsx";
import IntegrationNotice from "../integrations/IntegrationNotice.tsx";
import { useIntegration } from "../integrations/IntegrationContext.ts";
import { openPublicationTab, openImageCreation, withPublicationPdfPages } from '../state/publicationNavigation.ts';
import { useLibraryWorkspace } from "../state/LibraryWorkspaceContext.ts";
import { copyNoteDestination } from "../state/noteNavigation.ts";
import { isMeWikiManualNote } from "../domain/meWikiManual.ts";
import { ensureMeWikiManual } from "../domain/meWikiWorkspace.ts";
import ResearchManualSidebar from "./ResearchManualSidebar.tsx";
import ResearchImageLibrary from "./ResearchImageLibrary.tsx";
import ResearchLiterature, { ResearchBibliography } from "./ResearchLiterature.tsx";
import ResearchImageWorkspacePage from "./ResearchImageWorkspacePage.tsx";
import ResearchFooterQuickSettings from './ResearchFooterQuickSettings.tsx';
import { ResearchTagTreeToolbarContext } from "./ResearchTagTreeToolbarContext.ts";
import { isResearchRichBlock } from "../domain/researchRichContent.ts";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type DragEvent,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  ListTree,
  ListCollapse,
  Link2,
  FlaskConical,
  Sparkles,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  BookOpen,
  BookMarked,
  Atom,
  Images,
  Network,
  NotebookPen,
  Sigma,
  CircleUserRound,
  ExternalLink,
  Eye,
  Info,
  ListChecks,
  Settings2,
  Maximize2,
  Minimize2,
  MoveHorizontal,
  Save,
  ChevronsLeft,
  ChevronsRight,
  PanelLeft,
  PanelRight,
  Pencil,
  Rows2,
  Rows3,
  Trash2,
  Undo2,
  Tags,
  UnfoldVertical,
  X,
} from "lucide-react";
import {
  createResearchNote,
  createResearchContentBlock,
  commitResearchTextBlock,
  convertResearchBlockType,
  deleteResearchNote,
  insertResearchBlock,
  parseResearchMarkdown,
  removeResearchBlock,
  restoreRemovedResearchBlock,
  researchContentType,
  researchNoteCitationNumbers,
  updateResearchNote,
  type ResearchNotebookBlock,
  type ResearchNote,
  type ResearchContentType,
  type ResearchNotebookState,
  type RemovedResearchBlock,
} from "../domain/researchNotebook.ts";
import DeviceInspectorModal from "./DeviceInspectorModal.tsx";
import ResearchPdfWindowProvider from "./ResearchPdfWindow.tsx";
import { addSymbolEntry, type ResearchSymbolEntry } from "../domain/researchDictionary.ts";
import ResearchFormulaComposer from "./ResearchFormulaComposer.tsx";
import ResearchDictionary from "./ResearchDictionary.tsx";
import ResearchSymbolBacklinks from "./ResearchSymbolBacklinks.tsx";
import { VariableRecipePanel } from "./ResearchVariableRecipe.tsx";
import {
  ResearchVariableRecipeContext,
  type VariableRecipeRequest,
} from "./ResearchVariableRecipeContext.ts";
import ResearchMathText from "./ResearchMathText.tsx";
import ResearchNotebookRow, { type ResearchRowActions, type ResearchRowHandle } from "./ResearchNotebookRow.tsx";
import { researchTitleInputValue } from "../domain/researchTextPlaceholders.ts";
import ResearchCallout from "./ResearchCallout.tsx";
import { useSettingsDraft } from "./useSettingsDraft.ts";
import ResearchExamples from "./ResearchExamples.tsx";
import ResearchMediaBlock from "./ResearchMediaBlock.tsx";
import ResearchBookmarkBlock from "./ResearchBookmarkBlock.tsx";
import { importResearchMediaBlock } from "../state/importResearchMediaBlock.ts";
import { mediaBlockFileKind } from "../domain/researchMediaFormats.ts";
import { useNoteExport } from "./useNoteExport.tsx";
import { readResearchImageDrag, researchImageDragType } from "../state/researchImageDrag.ts";
import {
  researchLibraryImageSources,
  type ResearchLibraryImage,
  type ResearchMediaBlock as MediaBlock,
} from "../domain/researchMedia.ts";
import {
  containsReferencedFormula as hasExternalFormulaConsumer,
  createResearchFormulaConsumerIndex,
  findResearchFormula,
  type FormulaAddress,
} from "../domain/researchFormulaLinks.ts";
import {
  ResearchNoteOrganizationBar,
  ResearchNoteOrganizationPanel,
  ResearchNoteTags,
  ResearchNoteReviewStatus,
  ResearchNoteReviewTime,
} from "./ResearchNoteManagement.tsx";
import ResearchBlockInsert, {
  type BlockInsertOptions,
  type BlockInsertPosition,
  type ResearchBlockInsertHandle,
} from "./ResearchBlockInsert.tsx";
import ResearchSidebarResize from "./ResearchSidebarResize.tsx";
import ResearchSidebarTabs, { type ResearchSidebarTab } from './ResearchSidebarTabs.tsx';
import ResearchWorkspaceTabs from './ResearchWorkspaceTabs.tsx';
import ResearchWorkspaceTabStrip from './ResearchWorkspaceTabStrip.tsx';
import { workspacePageKey, workspacePageTitle, type ResearchWorkspacePage } from '../state/researchWorkspacePages.ts';
import { closeWorkspaceSessionTab, moveWorkspaceTab, readWorkspaceSession, saveWorkspaceSession, toggleWorkspacePin, workspaceTabList, type StoredWorkspaceSession } from '../state/researchWorkspaceSession.ts';
import { activatePrimaryReadingTab, adjacentTab, importReadingTabs, transferReadingTab } from '../state/researchPaneTabs.ts';
import { useWorkspaceScroll } from '../state/useWorkspaceScroll.ts';
import ResearchNoteTree from "./ResearchNoteTree.tsx";
import { useNoteBrowseMode } from "./useNoteBrowseMode.ts";
import ResearchNoteMoreMenu, {
  type ResearchNoteMenuAction,
} from "./ResearchNoteMoreMenu.tsx";
import ResearchNoteWidth from "./ResearchNoteWidth.tsx";
import ResearchNotePages from "./ResearchNotePages.tsx";
import { useNotePageView } from "../state/useNotePageView.ts";
import ResearchDecorationBlock from "./ResearchDecorationBlock.tsx";
import { createResearchDecoration } from "../domain/researchDecoration.ts";
import { useNoteWidth } from "../state/useNoteWidth.ts";
import ResearchTheoryMap from "./ResearchTheoryMap.tsx";
import ResearchTheoryDocuments from "./ResearchTheoryDocuments.tsx";
import {
  activeTheoryMapDocument,
  ensureTheoryMaps,
  getResearchTheoryMap,
  patchTheoryMapView,
  type TheoryReference,
} from "../domain/researchTheoryMap.ts";
import "./ResearchNotebook.css";
import { isDeferredNote } from "../domain/researchNoteCatalog.ts";
import './ResearchSidebarRibbons.css';
import {
  currentNoteLibrary,
  getNoteLibrary,
  libraryNotes,
  noteBasisIds,
  openLibraryNote,
  prepareLibraryNote,
  type ResearchNoteLibrary,
} from "../domain/researchNoteLibraries.ts";
import { useResearchLibrary } from "../state/useResearchNotebook.ts";
import { librarySaveLabel } from "./researchLibraryStatus.ts";
import ResearchTheoryDrawer from "./ResearchTheoryDrawer.tsx";
import {
  partitionTheoryBlocks,
  sectionInsertionBefore,
  setTheoryBlockSection,
  theoryAreaLabels,
  theoryReadingFlow,
  type TheoryContentArea,
} from "../domain/researchTheorySections.ts";
import { moveResearchBlocks } from "../domain/researchBlockMovement.ts";
import {
  findResearchBlock,
  flattenResearchBlocks,
  getResearchBlockContainer,
  researchContainerId,
  updateResearchBlockTree,
  type ResearchBlockContainer,
} from "../domain/researchBlockTree.ts";
import { researchBlockDropContainer, useResearchBlockDrag } from "./useResearchBlockDrag.ts";
import { useResearchTheoryDrawerLayout } from "./useResearchTheoryDrawerLayout.ts";
import { useDeleteConfirmation } from "./useDeleteConfirmation.ts";
import ResearchOutline from "./ResearchOutline.tsx";
import {
  buildResearchOutline,
  groupResearchHeadings,
  type ResearchOutlineHeading,
} from "../domain/researchOutline.ts";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import { ResearchWordCount, WordCountScope } from "./ResearchWordCount.tsx";
import { resolveResearchNoteAtom, type ResearchNoteAtomAddress } from '../domain/researchNoteAtoms.ts';
import ResearchReadingPane from './ResearchReadingPane.tsx';
import { readingTargetElement, whenReadingTargetIsReady, type ReadingContentTarget } from './researchReadingTarget.ts';
import ResearchReadingConnections from "./ResearchReadingConnections.tsx";
import { useNarrowResearchNoteHeader, useResearchNoteTitleLayout } from "./useResearchNoteHeader.ts";
import {
  closeReadingPane,
  createReadingPanes,
  detachReadingPane,
  openReadingPane,
  readingPanesInView,
  readingTabs,
  setPaneTabs,
  selectReadingPrimary,
  splitReadingPane,
} from "../state/researchReadingPanes.ts";
import { useResearchReadingPanes } from "../state/useResearchReadingPanes.ts";
import "./ResearchNoteLinks.css";

export interface ResearchEvidenceContext {
  runId: string;
  runTitle: string;
  time: number;
  loopId?: string;
  packetId?: string;
  eventLabel?: string;
}

const modeStorageKey = "mewiki:research-notebook-mode";
const sidebarStorageKey = "mewiki:research-notebook-sidebar-collapsed";
const outlineStorageKey = "mewiki:research-notebook-outline-collapsed";
const emptyNote: ResearchNote = { id: "", title: "", createdAt: "", updatedAt: "", blocks: [] };
const sidebarModes = [
  { view: "symbols", label: "符号", Icon: Sigma },
  { view: "terms", label: "术语", Icon: Atom },
  { view: "images", label: "图片库", Icon: Images },
  { view: "literature", label: "文献库", Icon: BookMarked },
  { view: "foundations", label: "基础理论", Icon: BookOpen },
  { view: "notes", label: "研究记录", Icon: NotebookPen },
  { view: "maps", label: "理论地图", Icon: Network },
] as const;
type MainSidebarView = typeof sidebarModes[number]["view"];
type SidebarView = MainSidebarView | "manual";
type RightSidebarView = 'outline' | 'backlinks' | 'recipe' | 'tabs' | 'ai';

function revealPaneInRail(rail: HTMLDivElement | null, id: string) {
  if (!rail) return;
  const pane = [...rail.querySelectorAll<HTMLElement>('.research-workspace-pane')].find(element => element.dataset.workspacePane === id);
  if (!pane) return;
  const bounds = rail.getBoundingClientRect(), rect = pane.getBoundingClientRect();
  if (rect.left < bounds.left) rail.scrollLeft += rect.left - bounds.left;
  else if (rect.right > bounds.right) rail.scrollLeft += rect.right - bounds.right;
}
type ContentTarget = FormulaAddress & { headingId?: string; atom?: ResearchNoteAtomAddress; linkedBlock?: boolean };

function loadReadOnlyMode() {
  try {
    return localStorage.getItem(modeStorageKey) !== "edit";
  } catch {
    return true;
  }
}

function loadSidebarCollapsed() {
  try {
    return localStorage.getItem(sidebarStorageKey) === "true";
  } catch {
    return false;
  }
}

function loadOutlineCollapsed() {
  try {
    const saved = localStorage.getItem(outlineStorageKey);
    if (saved !== null) return saved === "true";
  } catch {
    /* The outline remains usable without persistent browser storage. */
  }
  return window.matchMedia("(max-width: 999px)").matches;
}

function ResearchNoteTitle({
  title,
  placeholder,
  readOnly,
  onChange,
}: {
  title: string;
  placeholder: string;
  readOnly: boolean;
  onChange: (title: string) => void;
}) {
  useLocale();
  const ref = useRef<HTMLInputElement>(null);
  const previousReadOnly = useRef(readOnly);
  const source = readOnly ? title : researchTitleInputValue(title);
  useLayoutEffect(() => {
    // Sync external changes without treating text being typed as a legacy hint.
    if (
      ref.current &&
      (ref.current.value !== title || previousReadOnly.current !== readOnly)
    )
      ref.current.value = source;
    previousReadOnly.current = readOnly;
  }, [title, source, readOnly]);
  return (
    <input
      ref={ref}
      className="research-note-title"
      aria-label={t("笔记标题")}
      title={title || placeholder}
      placeholder={placeholder}
      defaultValue={source}
      readOnly={readOnly}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function EvidenceBlock({
  block,
  readOnly,
  onNote,
  onRemove,
  onComplete,
}: {
  block: Extract<ResearchNotebookBlock, { type: "evidence" }>;
  readOnly: boolean;
  onNote: (value: string) => void;
  onRemove: () => void;
  onComplete: () => void;
}) {
  useLocale();
  const [preview, edit, flush] = useSettingsDraft(block, patch => onNote(patch.note ?? ""), block.id);
  return (
    <article className="research-evidence-block">
      <div className="research-evidence-heading">
        <span>
          <BookmarkPlus size={14} />  {t("回放证据")}</span>
        {!readOnly && (
          <button
            data-tone="danger"
            data-ui="icon-action"
            className="research-remove-block"
            aria-label={t("移除回放证据")}
            onClick={onRemove}
            title={t("移除回放证据")}
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
      <strong>{block.runTitle}</strong>
      <span className="research-evidence-context">
        t = {block.time.toFixed(6)} s{block.loopId && ` · ${block.loopId}`}
        {block.packetId && ` · ${block.packetId}`}
        {block.eventLabel && ` · ${block.eventLabel}`}
      </span>
      <code>{block.runId}</code>
      {readOnly ? (
        block.note && (
          <p className="research-evidence-note research-read-text">
            <ResearchMathText text={block.note} />
          </p>
        )
      ) : (
        <input
          aria-label={t("回放观察备注")}
          placeholder={t("补充这条证据对应的观察…")}
          value={preview.note ?? ""}
          onChange={(event) => edit({ note: event.target.value })}
          onKeyDown={(event) => {
            if (
              event.key !== "Enter" ||
              !(event.ctrlKey || event.metaKey) ||
              event.shiftKey ||
              event.altKey ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.blur();
            flush();
            onComplete();
          }}
        />
      )}
    </article>
  );
}

export default function ResearchNotebook({
  state: inputState,
  onChange,
  citation,
  standalonePage = false,
}: {
  state: ResearchNotebookState;
  onChange: (next: ResearchNotebookState) => void;
  citation?: ResearchEvidenceContext;
  standalonePage?: boolean;
}) {
  useLocale();
  const settingsSection = useSettingsNavigation();
  const [settingsVisited, setSettingsVisited] = useState(settingsSection !== null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const workspace = useLibraryWorkspace();
  const aiPanelStorageKey = `mewiki:library:${encodeURIComponent(workspace.profile.id)}:ai-panel-open`;
  const [aiPanelVisibility, setAiPanelVisibility] = useState<'unopened' | 'visible' | 'hidden'>(() => {
    try { return localStorage.getItem(aiPanelStorageKey) === 'true' ? 'visible' : 'unopened'; }
    catch { return 'unopened'; }
  });
  const aiOpen = aiPanelVisibility === 'visible';
  const [aiTaskStatus, setAiTaskStatus] = useState<AiSession['status']>('idle');
  const aiPlacementKey = `mewiki:library:${encodeURIComponent(workspace.profile.id)}:ai-panel-placement:v1`;
  const [aiPlacement, setAiPlacement] = useState<{ mode: 'floating' | 'right'; outlineCollapsed: boolean }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(aiPlacementKey) ?? 'null');
      if (saved?.version === 1 && (saved.mode === 'floating' || saved.mode === 'right') && typeof saved.outlineCollapsed === 'boolean')
        return { mode: saved.mode, outlineCollapsed: saved.outlineCollapsed };
    } catch { /* Keep older floating preferences compatible. */ }
    return { mode: 'floating', outlineCollapsed: true };
  });
  const [aiDockActive, setAiDockActive] = useState(true);
  const [workspaceTabsActive, setWorkspaceTabsActive] = useState(false);
  const [rightContentTab, setRightContentTab] = useState<'outline' | 'backlinks'>('outline');
  const aiDocked = aiOpen && aiPlacement.mode === 'right';
  const [aiActivation, setAiActivation] = useState<AiPanelActivation>();
  const aiToggleRef = useRef<HTMLButtonElement | null>(null);
  const [aiSelectionRequest, setAiSelectionRequest] = useState<AiComposerAttachment>();
  const [aiReviewHost, setAiReviewHost] = useState<HTMLDivElement | null>(null);
  if (settingsSection && !settingsVisited) setSettingsVisited(true);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "," && !event.altKey && !event.shiftKey &&
          !document.querySelector('dialog[open]:not([data-testid="research-notebook"])')) {
        event.preventDefault(); openSettings("general");
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const state = useMemo(() => ensureTheoryMaps(inputState), [inputState]);
  const formulaConsumerIndex = useMemo(() => createResearchFormulaConsumerIndex({ notes: state.notes }), [state.notes]);
  const activeManual = (state.view === "notes" || state.view === "foundations") && state.notes.some(note => note.id === state.activeNoteId && isMeWikiManualNote(note));
  const manualPreferenceKey = `mewiki:manual-sidebar-open:${workspace.profile.id}`;
  const [manualOpen, setManualOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(manualPreferenceKey);
      if (saved !== null) return saved === "true";
    } catch { /* Help remains available without persistent preferences. */ }
    return activeManual;
  });
  useEffect(() => {
    try { localStorage.setItem(manualPreferenceKey, String(manualOpen)); }
    catch { /* Keep the preference for the current window. */ }
  }, [manualOpen, manualPreferenceKey]);
  const [manualQuery, setManualQuery] = useState("");
  const [categoryToolbar, setCategoryToolbar] = useState<HTMLDivElement | null>(null);
  const visibleSidebarModes = manualOpen ? [...sidebarModes, { view: "manual" as const, label: "使用手册", Icon: BookMarked }] : sidebarModes;
  const contentKey = JSON.stringify([state.view, state.view === "dictionary"
    ? [state.activeSymbolId, state.activeTermId]
    : state.view === "maps" ? state.theoryMaps?.activeMapId : state.activeNoteId]);
  const contentSidebarView: SidebarView = state.view === "dictionary" ? state.activeTermId ? "terms" : "symbols" : activeManual && manualOpen ? "manual" : state.view;
  const [sidebarNavigation, setSidebarNavigation] = useState<{ contentKey: string; view: SidebarView }>({ contentKey, view: contentSidebarView });
  const sidebarView = sidebarNavigation.contentKey === contentKey ? sidebarNavigation.view : contentSidebarView;
  const manualReturnView = useRef<MainSidebarView>(state.view === "dictionary" ? state.activeTermId ? "terms" : "symbols" : state.view);
  const browseSidebar = useCallback((view: SidebarView) => {
    if (view !== "manual") manualReturnView.current = view;
    setSidebarNavigation({ contentKey, view });
  }, [contentKey]);
  const showingNoteSidebar = sidebarView === "notes" || sidebarView === "foundations";
  const sidebarNoteLibrary: ResearchNoteLibrary = sidebarView === "foundations" ? "foundation" : "research";
  const noteBrowse = useNoteBrowseMode(workspace.profile.id, sidebarNoteLibrary, state);
  const manualSidebarState = useMemo(() => sidebarView === "manual" ? ensureMeWikiManual(state) : state, [sidebarView, state]);
  const integration = useIntegration();
  const confirmDelete = useDeleteConfirmation();
  const latestState = useRef(state);
  useLayoutEffect(() => {
    latestState.current = state;
  }, [state]);
  const importRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const deleteDialogRef = useRef<HTMLElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const insertedBlockRef = useRef<string | null>(null);
  const externalInsertion = useRef<AbortController | null>(null);
  const [noteEmbedInsertion, setNoteEmbedInsertion] = useState<{
    noteId: string; blockId: string; adjacentBlockId?: string; position: BlockInsertPosition;
    area?: TheoryContentArea; container?: ResearchBlockContainer;
  } | null>(null);
  const blockInsertionMenus = useRef(
    new Map<string, ResearchRowHandle>(),
  );
  const calloutInsertionMenus = useRef(new Map<string, ResearchBlockInsertHandle>());
  const locatedContentRef = useRef<ContentTarget | null>(null);
  const [contentTarget, setContentTarget] = useState<ContentTarget | null>(null);
  const workspaceSessionScope = workspace.profile.id;
  const [workspaceSessionState, setWorkspaceSessionState] = useState(() => ({
    scope: workspaceSessionScope,
    session: readWorkspaceSession(workspaceSessionScope),
  }));
  const workspaceSession = workspaceSessionState.scope === workspaceSessionScope
    ? workspaceSessionState.session : readWorkspaceSession(workspaceSessionScope);
  const restoredWorkspaceScope = useRef<string | null>(null);
  const pendingWorkspaceRestore = useRef<{ scope: string; id: string } | null>(null);
  if (workspaceSessionState.scope !== workspaceSessionScope) {
    setWorkspaceSessionState({ scope: workspaceSessionScope, session: workspaceSession });
  }
  const setWorkspaceSession = (update: (current: StoredWorkspaceSession) => StoredWorkspaceSession) => {
    setWorkspaceSessionState(current => {
      const base = current.scope === workspaceSessionScope ? current.session : readWorkspaceSession(workspaceSessionScope);
      const session = update(base);
      return session === base ? current : { scope: workspaceSessionScope, session };
    });
  };
  const openedWorkspacePages = workspaceSession.pages;
  const setOpenedWorkspacePages = (update: ResearchWorkspacePage[] | ((pages: ResearchWorkspacePage[]) => ResearchWorkspacePage[])) => {
    setWorkspaceSession(current => ({
      ...current,
      pages: typeof update === 'function' ? update(current.pages) : update,
    }));
  };
  const [activeImagePageId, setActiveImagePageId] = useState<string | null>(null);
  const [pendingDeleteNoteId, setPendingDeleteNoteId] = useState<string | null>(
    null,
  );
  const [importError, setImportError] = useState("");
  const [publicationError, setPublicationError] = useState("");
  const [blockConversionError, setBlockConversionError] = useState<{
    noteId: string;
    text: string;
  } | null>(null);
  const [mediaImportStatus, setMediaImportStatus] = useState<{
    noteId: string;
    directory: string | null;
    text: string;
  } | null>(null);
  const mediaImportOperation = useRef<AbortController | null>(null);
  const [noteMapTools, setNoteMapTools] = useState<HTMLDivElement | null>(null);
  const [drawersExiting, setDrawersExiting] = useState(false);
  const [exampleTabs, setExampleTabs] = useState<Record<string, string>>({});
  const [copiedResearchBlock, setCopiedResearchBlock] = useState<{ libraryId: string; token: string; block: ResearchNotebookBlock } | null>(null);
  const library = useResearchLibrary();
  const { controller } = library;
  const notebookShell = useRef<HTMLDivElement>(null);
  const saveFocus = useRef<HTMLElement>(null);
  const [manualSaveNote, setManualSaveNote] = useState("");
  const [noteWidth, setNoteWidth] = useNoteWidth(workspace.profile.id);
  const [widthTrigger, setWidthTrigger] = useState<HTMLButtonElement | null>(null);
  const manualSave = !!library.directory && !library.autosave.enabled;
  const [fullPage, setFullPage] = useState(false);
  const [readOnly, setReadOnly] = useState(loadReadOnlyMode);
  const [removedBlocks, setRemovedBlocks] = useState<Record<string, RemovedResearchBlock[]>>({});
  const [blockUndoError, setBlockUndoError] = useState<string | null>(null);
  const activeBlockControls = useRef<WeakRef<HTMLElement> | null>(null);
  useLayoutEffect(() => () => {
    const previous = activeBlockControls.current?.deref();
    if (previous) delete previous.dataset.blockActionsActive;
    activeBlockControls.current = null;
  }, [workspace.profile.id, library.directory]);
  const [blockClipboardStatus, setBlockClipboardStatus] = useState("");
  const [sidebarCollapsed, setSidebarCollapsed] =
    useState(loadSidebarCollapsed);
  const [outlineCollapsed, setOutlineCollapsed] =
    useState(loadOutlineCollapsed);
  // Measure the workspace itself so embedded notebooks also adapt to the available space.
  const [mobile, setMobile] = useState(false);
  useLayoutEffect(() => {
    const shell = notebookShell.current;
    if (!shell) return;
    const measure = () => {
      const width = shell.getBoundingClientRect().width;
      if (width > 0) setMobile(width < 720);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [state.open]);
  const leftRibbon = !mobile && sidebarCollapsed;
  const rightRibbon = !mobile && outlineCollapsed;
  const rightPinned = !mobile && !outlineCollapsed;
  const edgeScope = JSON.stringify([contentKey, workspace.profile.id, settingsSection, sidebarCollapsed, outlineCollapsed, mobile]);
  const [edgePanel, setEdgePanel] = useState<{ side: 'left' | 'right'; scope: string } | null>(null);
  if (edgePanel && edgePanel.scope !== edgeScope) setEdgePanel(null);
  const edgeTrigger = useRef<HTMLButtonElement | null>(null);
  const leftPeek = (mobile || sidebarCollapsed) && edgePanel?.scope === edgeScope && edgePanel.side === 'left';
  const rightPeek = (mobile || outlineCollapsed) && edgePanel?.scope === edgeScope && edgePanel.side === 'right';
  const revealSidebar = useCallback((side: 'left' | 'right') => {
    if (mobile) {
      edgeTrigger.current = notebookShell.current?.querySelector<HTMLButtonElement>(`.research-mobile-${side}-toggle`) ?? null;
      setEdgePanel({ side, scope: edgeScope });
    } else if (side === 'left') setSidebarCollapsed(false);
    else setOutlineCollapsed(false);
  }, [mobile, edgeScope, setSidebarCollapsed, setOutlineCollapsed]);
  const closeEdgePanel = useCallback((restoreFocus = false) => {
    setEdgePanel(null);
    if (restoreFocus && edgeTrigger.current?.isConnected) edgeTrigger.current.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!leftPeek && !rightPeek) return;
    const pointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      // Portalled menus and dialogs own their dismissal and must remain usable.
      if (target.closest('[role="dialog"], dialog:not([data-testid="research-notebook"]), [role="menu"], [role="listbox"], [popover]:popover-open')) return;
      if (target.closest(".research-mobile-toggle")) return;
      if (target.closest(leftPeek
        ? '.research-notebook-mode-tabs, .research-notebook-sidebar, .research-dictionary-sidebar, .research-sidebar-footer'
        : '.research-sidebar-ribbon.is-right, .research-note-outline, .mewiki-ai-floating-panel[data-placement="right"]')) return;
      closeEdgePanel();
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      closeEdgePanel(true);
    };
    document.addEventListener('pointerdown', pointerDown);
    document.addEventListener('keydown', keyDown);
    return () => {
      document.removeEventListener('pointerdown', pointerDown);
      document.removeEventListener('keydown', keyDown);
    };
  }, [leftPeek, rightPeek, closeEdgePanel]);
  const [recipeActive, setRecipeActive] = useState(false);
  const [recipeInspection, setRecipeInspection] = useState<
    (VariableRecipeRequest & { key: number; paneId?: string }) | null
  >(null);
  const outlineToggleRef = useRef<HTMLButtonElement>(null);
  const restoreOutlineToggleFocus = useRef(false);
  useLayoutEffect(() => {
    if (!restoreOutlineToggleFocus.current) return;
    restoreOutlineToggleFocus.current = false;
    const frame = requestAnimationFrame(() => outlineToggleRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [outlineCollapsed]);
  const readingRail = useRef<HTMLDivElement>(null);
  const revealReadingPane = useRef<string | null>(null);
  const loadedReadingScope = useRef<string | null>(null);
  const readingContents = useRef(new Map<string, HTMLDivElement>());
  const secondaryContentRef = useRef<HTMLDivElement | null>(null);
  const [readingTarget, setReadingTarget] = useState<{
    paneId: string;
    target: ReadingContentTarget;
  } | null>(null);
  const [menuPanel, setMenuPanel] = useState<{
    noteId: string;
    panel: "tags" | "metadata";
    trigger: HTMLButtonElement;
  } | null>(null);
  const [noteHeader, setNoteHeader] = useState<HTMLDivElement | null>(null);
  const narrowHeader = useNarrowResearchNoteHeader(noteHeader);
  const isFullPage = standalonePage || fullPage;
  const notesInLibrary = libraryNotes(state);
  const note = notesInLibrary.find((item) => item.id === state.activeNoteId) ??
    notesInLibrary[0] ??
    state.notes[0] ?? emptyNote;
  const citationNumbers = useMemo(() => researchNoteCitationNumbers(note, state.notes), [note, state.notes]);
  const [paged, setPaged] = useNotePageView(workspace.profile.id, note, scrollRef);
  useLayoutEffect(
    () => () => {
      externalInsertion.current?.abort();
      externalInsertion.current = null;
      setNoteEmbedInsertion(null);
    },
    [note.id, library.directory, readOnly, state.view, state.open, exampleTabs],
  );
  useEffect(() => {
    return () => {
      mediaImportOperation.current?.abort();
      mediaImportOperation.current = null;
      setMediaImportStatus(null);
    };
  }, [note.id, library.directory, readOnly]);
  const readingScope =
    library.status === "loading" ? null : (library.directory ?? "browser");
  const [synchronizedReading, setReading] = useResearchReadingPanes(
    note.id,
    new Set(state.notes.map((note) => note.id)),
    readingScope,
    workspaceSessionScope,
  );
  const primaryPane = synchronizedReading.panes.find(
    (pane) => pane.id === "primary",
  );
  const extraPanes = synchronizedReading.panes.filter(
    (pane) => pane.id !== "primary",
  );
  const activeReadingPane =
    synchronizedReading.panes.find(
      (pane) => pane.id === synchronizedReading.activeId,
    ) ?? primaryPane;
  const outlinedNote =
    state.notes.find((note) => note.id === activeReadingPane?.noteId) ?? note;
  const needsLibrary = aiPanelVisibility !== "unopened" || state.view === "maps" || state.view === "dictionary" ||
    !!state.theoryMaps?.noteViewOpen || !!activeImagePageId || sidebarView === "images" || sidebarView === "terms" || sidebarView === "symbols";
  const visibleIds = JSON.stringify([note.id,...synchronizedReading.panes.map(pane => pane.noteId),
    ...openedWorkspacePages.filter(page => page.kind === "formula").map(page => page.id)]);
  const requiredBodies = useMemo(() => {
    const wanted = new Set<string>(JSON.parse(visibleIds));
    return state.notes.filter(item => isDeferredNote(item) && (needsLibrary || wanted.has(item.id))).map(item => item.id);
  }, [state.notes,visibleIds,needsLibrary]);
  const requiredKey = JSON.stringify(requiredBodies);
  useEffect(() => {
    if (requiredKey !== "[]") void controller.loadNotes(JSON.parse(requiredKey)).catch(() => {});
  }, [requiredKey,controller,library.revision]);
  const showingNotes = state.view === "notes" || state.view === "foundations";
  const canInsertLibraryImage = !!primaryPane && !!note.id && showingNotes && !readOnly &&
    !state.theoryMaps?.noteViewOpen && !workspace.switching && !library.busy;
  // Only the action gutter and native clipboard handling use this transient DOM selection.
  const selectBlockActions = (pane: HTMLElement, target: EventTarget | null) => {
    const block = target instanceof Element
      ? target.closest<HTMLElement>(".research-note-block")
      : null;
    const { readingPaneId, readingNoteId } = pane.dataset;
    const next = readingPaneId && readingNoteId && block?.dataset.blockId && pane.contains(block) ? block : null;
    const previous = activeBlockControls.current?.deref();
    if (previous === next) return;
    if (previous) delete previous.dataset.blockActionsActive;
    if (next) next.dataset.blockActionsActive = "true";
    activeBlockControls.current = next ? new WeakRef(next) : null;
  };
  const blockUndoScope = JSON.stringify([library.directory, note.id]);
  const lastRemovedBlock = removedBlocks[blockUndoScope]?.at(-1);
  const canUndoBlockDeletion = !!lastRemovedBlock && !!primaryPane && state.open && showingNotes &&
    !readOnly && !state.theoryMaps?.noteViewOpen && !settingsSection && !workspace.switching &&
    !library.busy && library.status !== "loading";
  const undoBlockDeletion = useCallback(() => {
    if (!canUndoBlockDeletion || !lastRemovedBlock || controller.getSnapshot().busy) return;
    const current = ensureTheoryMaps(controller.getSnapshot().notebook);
    const next = restoreRemovedResearchBlock(current, note.id, lastRemovedBlock);
    setRemovedBlocks((history) => ({
      ...history,
      [blockUndoScope]: (history[blockUndoScope] ?? []).slice(0, -1),
    }));
    setBlockUndoError(next === current ? blockUndoScope : null);
    saveFocus.current?.focus({ preventScroll: true });
    if (next !== current) onChange(next);
  }, [blockUndoScope, canUndoBlockDeletion, controller, lastRemovedBlock, note.id, onChange]);

  useEffect(() => {
    if (!canUndoBlockDeletion || activeReadingPane?.id !== "primary") return;
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey ||
          event.key.toLowerCase() !== "z" || event.defaultPrevented ||
          event.repeat || event.isComposing || event.keyCode === 229) return;
      const editor = saveFocus.current;
      const active = document.activeElement;
      if (!editor || !(active instanceof HTMLElement) || !editor.contains(active) ||
          active.isContentEditable || active.closest('input, textarea, select, [role="textbox"], [popover], [role="dialog"], [role="alertdialog"]') ||
          document.querySelector('dialog[open]:not([data-testid="research-notebook"]), [role="alertdialog"][aria-modal="true"]')) return;
      event.preventDefault();
      undoBlockDeletion();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [activeReadingPane?.id, canUndoBlockDeletion, undoBlockDeletion]);

  const saveNow = useCallback(() => {
    if (controller.getSnapshot().busy || workspace.switching) return;
    setManualSaveNote(note.id);
    void controller.flush().catch(() => { /* The controller publishes conflicts and errors. */ });
  }, [controller, note.id, workspace.switching]);
  useEffect(() => {
    if (!state.open || settingsSection || (!manualSave && (!showingNotes || !note.id))) return;
    const save = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "s") return;
      const focusTarget = showingNotes ? saveFocus.current : null;
      if (!focusTarget && !manualSave) return;
      const notebook = notebookShell.current?.closest('dialog[data-testid="research-notebook"]');
      const active = document.activeElement;
      if (!notebook || !active || active.closest("dialog[open]") !== notebook || event.defaultPrevented) return;
      event.preventDefault();
      if (event.repeat || event.isComposing || event.keyCode === 229 || controller.getSnapshot().busy || workspace.switching) return;
      // A real focus destination lets text editors commit through their normal blur handlers.
      if (active instanceof HTMLInputElement && active.hasAttribute("data-research-commit-on-blur")) {
        active.blur();
      } else if (active instanceof HTMLElement && (active.isContentEditable || active.matches("input, textarea")) &&
          (readingRail.current?.contains(active) || active.hasAttribute("data-research-text-picker-search")) &&
          (!active.closest("[popover]") || active.hasAttribute("data-research-text-picker-search"))) {
        const pane = active.closest<HTMLElement>("[data-reading-pane-id]") ?? focusTarget;
        if (pane) pane.focus({ preventScroll: true });
        else active.blur();
      }
      saveNow();
    };
    window.addEventListener("keydown", save, true);
    return () => window.removeEventListener("keydown", save, true);
  }, [controller, manualSave, note.id, saveNow, settingsSection, showingNotes, state.open, workspace.switching]);
  const compactHeader =
    showingNotes &&
    !!primaryPane &&
    notesInLibrary.length > 0 &&
    (extraPanes.length > 0 || narrowHeader) &&
    !state.theoryMaps?.noteViewOpen;
  const isFoundation = getNoteLibrary(note) === "foundation";
  const noteTitleLayout = useResearchNoteTitleLayout(noteHeader, JSON.stringify([
    note.id, note.title, note.tags, readOnly, compactHeader, state.view, state.theoryMaps?.noteViewOpen, interfaceLocale(),
  ]));
  const {
    drawers,
    setDrawers,
    setFrame,
    frameStyle,
    resizing,
    resizeHandle,
    middleCollapsed,
    revealDerivation,
    fillEqually,
  } = useResearchTheoryDrawerLayout(
    state.open &&
      showingNotes &&
      isFoundation &&
      !state.theoryMaps?.noteViewOpen,
  );
  const drawersActive = isFoundation && drawers.enabled;
  const derivationHidden = drawersActive && middleCollapsed;
  const separateTheoryContent =
    isFoundation && (drawers.enabled || drawersExiting);
  const areas = partitionTheoryBlocks(note.blocks);
  const emptyLibrary = notesInLibrary.length === 0;
  const selectedSymbol =
    state.symbols.find((entry) => entry.id === state.activeSymbolId) ??
    state.symbols[0];
  const symbolBacklinksAvailable =
    state.view === "dictionary" && !state.activeTermId && !!selectedSymbol;
  const outlineContentAvailable =
    symbolBacklinksAvailable ||
    (showingNotes &&
      !emptyLibrary &&
      !!primaryPane &&
      !state.theoryMaps?.noteViewOpen);
  const mobileSidebarOpen = mobile && (leftPeek || rightPeek);
  const outlineVisible = rightPinned || rightPeek;
  const aiDockSelected = aiDocked && (aiDockActive || (!outlineContentAvailable && !workspaceTabsActive));
  const workspaceTabsSelected = !aiDockSelected && (workspaceTabsActive || !outlineContentAvailable);
  const rightPanelLabel = aiDockSelected ? t('AI 工作区') : workspaceTabsSelected ? t('标签页管理') : recipeActive
    ? t("变量配方")
    : symbolBacklinksAvailable
      ? t("反向链接")
      : t("文章大纲");
  const currentWorkspacePage: ResearchWorkspacePage | undefined = showingNotes
    ? primaryPane && !emptyLibrary ? { kind: state.theoryMaps?.noteViewOpen ? 'note-map' : 'note', id: note.id } : undefined
    : state.view === 'maps' ? { kind: 'map', id: activeTheoryMapDocument(state).id }
      : state.activeTermId ? { kind: 'term', id: state.activeTermId }
        : selectedSymbol ? { kind: 'symbol', id: selectedSymbol.id } : undefined;
  const formulaWorkspacePage: ResearchWorkspacePage | undefined = currentWorkspacePage?.kind === 'note' && contentTarget?.noteId === note.id && !contentTarget.headingId
    ? { kind: 'formula', id: note.id, blockId: contentTarget.formulaId } : undefined;
  const currentPageKey = currentWorkspacePage && workspacePageKey(currentWorkspacePage);
  const currentFormulaKey = formulaWorkspacePage && workspacePageTitle(state, formulaWorkspacePage) ? workspacePageKey(formulaWorkspacePage) : undefined;
  const activeWorkspacePage = formulaWorkspacePage ?? currentWorkspacePage;
  const activeImagePage = state.imageLibrary?.find(image => image.assetId === activeImagePageId);
  const activeImagePageKey = activeImagePage ? workspacePageKey({ kind: 'image', id: activeImagePage.assetId }) : undefined;
  const [observedWorkspacePage, setObservedWorkspacePage] = useState<string>();
  const [observedWorkspaceTab, setObservedWorkspaceTab] = useState<string>();
  if (library.status !== 'loading' && observedWorkspacePage !== currentPageKey) {
    setObservedWorkspacePage(currentPageKey);
    if (contentTarget && (currentWorkspacePage?.kind !== 'note' || contentTarget.noteId !== currentWorkspacePage.id)) setContentTarget(null);
  }
  if (library.status !== 'loading') {
    const pages = openedWorkspacePages.filter(page => workspacePageTitle(state, page) !== undefined);
    const tabKey = currentFormulaKey ?? currentPageKey;
    if (observedWorkspaceTab !== tabKey) {
      setObservedWorkspaceTab(tabKey);
      const page = currentFormulaKey ? formulaWorkspacePage : currentWorkspacePage;
      if (page && workspacePageTitle(state, page) !== undefined && !pages.some(item => workspacePageKey(item) === tabKey)) pages.push(page);
    }
    if (pages.length !== openedWorkspacePages.length || pages.some((page, index) => page !== openedWorkspacePages[index])) setOpenedWorkspacePages(pages);
  }
  const outline = useMemo(
    () => buildResearchOutline(note.blocks),
    [note.blocks],
  );
  const displayedOutline = useMemo(
    () => outlinedNote.blocks === note.blocks ? outline : buildResearchOutline(outlinedNote.blocks),
    [outlinedNote.blocks, note.blocks, outline],
  );
  const headingsByBlock = useMemo(() => groupResearchHeadings(outline), [outline]);
  const pendingDeleteNote = state.notes.find(
    (item) => item.id === pendingDeleteNoteId,
  );
  const activateReadingPane = (id: string) =>
    setReading((current) =>
      current.activeId === id ? current : { ...current, activeId: id },
    );
  const openLinkedNote = (
    sourceId: string,
    targetId: string,
    blockId?: string,
    sourceElement?: HTMLElement,
    atom?: ResearchNoteAtomAddress,
  ) => {
    const targetNote = latestState.current.notes.find(note => note.id === targetId);
    if (targetNote && isDeferredNote(targetNote) && atom) {
      void controller.loadNotes([targetId]).then(() => {
        latestState.current = ensureTheoryMaps(controller.getSnapshot().notebook);
        if (latestState.current.notes.some(item => item.id === targetId && !isDeferredNote(item)))
          openLinkedNote(sourceId,targetId,blockId,sourceElement,atom);
      }).catch(cause => setImportError(cause.message));
      return;
    }
    if (!targetNote || atom && !resolveResearchNoteAtom(targetNote.blocks, atom)) return;
    const sourceBlock = sourceElement?.closest<HTMLElement>("[data-block-id]");
    const linkIndex =
      sourceBlock && sourceElement
        ? [...sourceBlock.querySelectorAll("a.research-note-link")]
            .filter((link) => link.closest("[data-block-id]") === sourceBlock)
            .indexOf(sourceElement)
        : -1;
    const reference =
      sourceBlock?.dataset.blockId && linkIndex >= 0
        ? { blockId: sourceBlock.dataset.blockId, linkIndex }
        : undefined;
    const next = openReadingPane(
      synchronizedReading,
      sourceId,
      targetId,
      crypto.randomUUID(),
      blockId,
      reference,
      atom,
    );
    revealReadingPane.current = next.activeId;
    setReading(next);
    if (blockId && next.activeId) {
      if (next.activeId === "primary")
        openContent({ noteId: targetId, blockId }, undefined, false, atom);
      else setReadingTarget({ paneId: next.activeId, target: { blockId, atom } });
    } else setReadingTarget(null);
  };
  const latestOpenLinkedNote = useRef(openLinkedNote);
  useLayoutEffect(() => { latestOpenLinkedNote.current = openLinkedNote; });
  const primaryLinkContext = useMemo(() => ({
    notes: state.notes, symbols: state.symbols, terms: state.terms ?? [], state, citationNumbers,
    sourceNoteId: note.id,
    openNote: (id: string, blockId?: string, source?: HTMLElement, atom?: ResearchNoteAtomAddress) =>
      latestOpenLinkedNote.current("primary", id, blockId, source, atom),
  }), [state, citationNumbers, note.id]);
  const inspectRecipe = useCallback((request: VariableRecipeRequest) => {
    const paneId = request.target.closest<HTMLElement>("[data-reading-pane-id]")?.dataset.readingPaneId;
    setRecipeInspection(previous => ({ ...request, paneId, key: (previous?.key ?? 0) + 1 }));
    setRecipeActive(true);
    setAiDockActive(false);
    setWorkspaceTabsActive(false);
    revealSidebar('right');
  }, [revealSidebar]);
  const closeReading = (id: string) => {
    const next = closeReadingPane(synchronizedReading, id);
    if (id === 'primary') setOpenedWorkspacePages(current => current.filter(page => {
      const key = workspacePageKey(page);
      return key !== currentPageKey && key !== currentFormulaKey;
    }));
    revealReadingPane.current = next.activeId;
    setReading(next);
    if (next.panes.length && next.primaryNoteId !== note.id)
      onChange(openLibraryNote(latestState.current, next.primaryNoteId));
  };
  const applyNavigationChange = (next: ResearchNotebookState) => {
    setActiveImagePageId(null);
    setContentTarget(null);
    if (
      next.activeNoteId !== state.activeNoteId ||
      !synchronizedReading.panes.length
    )
      setReading(selectReadingPrimary(synchronizedReading, next.activeNoteId));
    onChange(next);
  };
  const openManual = () => {
    if (sidebarView !== "manual") manualReturnView.current = sidebarView;
    setManualOpen(true);
    revealSidebar('left');
    browseSidebar("manual");
  };
  const closeManual = () => {
    const restoreFocus = document.activeElement?.closest("#research-manual-sidebar");
    setManualOpen(false);
    if (sidebarView === "manual") browseSidebar(manualReturnView.current);
    if (restoreFocus) window.requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.research-notebook-mode-tabs [aria-selected="true"]')?.focus({ preventScroll: true }));
  };
  const toggleManual = () => manualOpen ? closeManual() : openManual();
  useLayoutEffect(() => {
    secondaryContentRef.current =
      readingContents.current.get(activeReadingPane?.id ?? "") ?? null;
  });
  useLayoutEffect(() => {
    if (readingScope !== loadedReadingScope.current) {
      loadedReadingScope.current = readingScope;
      if (readingScope !== null)
        revealReadingPane.current = synchronizedReading.activeId;
    }
    const target = revealReadingPane.current;
    if (!target || !showingNotes) return;
    revealReadingPane.current = null;
    revealPaneInRail(readingRail.current, target);
  }, [
    synchronizedReading.activeId,
    synchronizedReading.displayOrder,
    synchronizedReading.panes,
    readingScope,
    showingNotes,
  ]);

  useEffect(() => {
    if (!drawersExiting) return;
    // Also finish if a hidden page or reduced-motion setting cancels transitionend.
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? 0
      : 300;
    const timer = window.setTimeout(() => setDrawersExiting(false), delay);
    return () => window.clearTimeout(timer);
  }, [drawersExiting]);

  const toggleDrawers = () => {
    setDrawersExiting(drawers.enabled);
    setDrawers((current) => ({ ...current, enabled: !current.enabled }));
  };

  useEffect(() => {
    try {
      localStorage.setItem(modeStorageKey, readOnly ? "read" : "edit");
    } catch {
      // The mode remains usable when browser storage is unavailable.
    }
  }, [readOnly]);

  useEffect(() => {
    try {
      localStorage.setItem(sidebarStorageKey, String(sidebarCollapsed));
    } catch {
      // Collapsing remains available when browser storage is unavailable.
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(outlineStorageKey, String(outlineCollapsed));
    } catch {
      /* The in-memory toggle remains available. */
    }
  }, [outlineCollapsed]);
  useEffect(() => {
    try { localStorage.setItem(aiPanelStorageKey, String(aiOpen)); }
    catch { /* The panel remains usable without saved preferences. */ }
  }, [aiPanelStorageKey, aiOpen]);
  useEffect(() => {
    try { localStorage.setItem(aiPlacementKey, JSON.stringify({ version: 1, ...aiPlacement })); }
    catch { /* Placement remains usable when browser preferences cannot be saved. */ }
  }, [aiPlacementKey, aiPlacement]);

  useEffect(() => {
    const openDictionaryEntry = (event: Event) => {
      const detail = (event as CustomEvent<{ kind?: "term" | "symbol"; id?: string } | string>).detail;
      const kind = typeof detail === "string" ? "symbol" : detail?.kind;
      const entryId = typeof detail === "string" ? detail : detail?.id;
      if (!entryId || (kind !== "term" && kind !== "symbol")) return;
      browseSidebar(kind === "term" ? "terms" : "symbols");
      onChange(kind === "term"
        ? { ...state, view: "dictionary", activeTermId: entryId, activeSymbolId: "" }
        : { ...state, view: "dictionary", activeSymbolId: entryId, activeTermId: undefined });
    };
    window.addEventListener("research-dictionary-open", openDictionaryEntry);
    return () =>
      window.removeEventListener(
        "research-dictionary-open",
        openDictionaryEntry,
      );
  }, [onChange, state, browseSidebar]);
  useEffect(() => {
    if (
      !contentTarget ||
      locatedContentRef.current === contentTarget ||
      (state.view !== "notes" && state.view !== "foundations") ||
      state.activeNoteId !== contentTarget.noteId ||
      !state.open
    )
      return;
    const container = pageRef.current;
    if (!container) return;
    let cancelled = false;
    const locate = (element: HTMLElement) => {
      if (cancelled || !element.isConnected) return;
      locatedContentRef.current = contentTarget;
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: "center", inline: "nearest" });
      if (contentTarget.headingId || contentTarget.atom || contentTarget.linkedBlock) {
        for (const animation of pageRef.current?.getAnimations({
          subtree: true,
        }) ?? [])
          if (animation.id === "research-heading-location") animation.cancel();
        const highlight = element.animate(
          [
            { backgroundColor: "var(--mewiki-ui-info-soft)", offset: 0 },
            { backgroundColor: "var(--mewiki-ui-info-soft)", offset: 0.8 },
            { backgroundColor: "transparent", offset: 1 },
          ],
          { duration: 1500, easing: "ease" },
        );
        highlight.id = "research-heading-location";
      }
    };
    const locateWhenRendered = () => {
      const blockElement = container.querySelector<HTMLElement>(
        `[data-block-id="${CSS.escape(contentTarget.formulaId)}"]`,
      ) ?? undefined;
      const element = readingTargetElement(blockElement, contentTarget);
      if (!element?.getClientRects().length || element.closest("[inert]")) return false;
      const animations = container.querySelector(".research-note-content-frame")?.getAnimations() ?? [];
      if (animations.length)
        void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => locate(element));
      else locate(element);
      return true;
    };
    const waitForBlock = contentTarget.atom || contentTarget.linkedBlock;
    const stopWaiting = waitForBlock ? whenReadingTargetIsReady(container, locateWhenRendered) : undefined;
    if (!waitForBlock) locateWhenRendered();
    return () => {
      cancelled = true;
      stopWaiting?.();
    };
  }, [
    contentTarget,
    state.view,
    state.activeNoteId,
    state.open,
    state.theoryMaps?.noteViewOpen,
    drawers.given,
    drawers.conclusion,
    drawersActive,
    separateTheoryContent,
    derivationHidden,
    exampleTabs,
    note.blocks,
  ]);
  useEffect(() => {
    if (!pendingDeleteNote || !state.open) return;
    const frame = window.requestAnimationFrame(() =>
      cancelDeleteRef.current?.focus(),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [pendingDeleteNote, state.open]);
  useLayoutEffect(() => {
    if (!insertedBlockRef.current) return;
    const element = pageRef.current?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(insertedBlockRef.current)}"]`);
    if (!element) return;
    const row = blockInsertionMenus.current.get(insertedBlockRef.current);
    insertedBlockRef.current = null;
    element.scrollIntoView({ block: element.closest(".research-sheet-boundary") ? "center" : "nearest" });
    // Let a text row focus its editor directly, avoiding a focus/blur cycle on the preview.
    if (row?.beginEdit()) return;
    const focusTarget = element.querySelector<HTMLElement>(
      ".research-editable-text, textarea, .research-formula-edit-button, input, .research-example-start",
    ) ?? element.querySelector<HTMLElement>(
      ":scope > .research-callout > .research-callout-body > .research-note-blocks > .research-note-insert-tail .research-block-insert-trigger",
    );
    focusTarget?.focus({ preventScroll: true });
  }, [note?.blocks, drawers.given, drawers.conclusion]);

  const openContent = (ref: TheoryReference & { linkedBlock?: boolean }, headingId?: string, keepFilters = false, atom?: ResearchNoteAtomAddress) => {
    const targetNote = latestState.current.notes.find((note) => note.id === ref.noteId);
    if (targetNote && isDeferredNote(targetNote) && ref.blockId) {
      void controller.loadNotes([ref.noteId]).then(() => {
        latestState.current = ensureTheoryMaps(controller.getSnapshot().notebook);
        if (latestState.current.notes.some(item => item.id === ref.noteId && !isDeferredNote(item)))
          openContent(ref,headingId,keepFilters,atom);
      }).catch(cause => setImportError(cause.message));
      return;
    }
    const location =
      targetNote && ref.blockId
        ? findResearchBlock(targetNote.blocks, ref.blockId)
        : undefined;
    if (!targetNote || (ref.blockId && !location)) return;
    const atomTarget = atom && resolveResearchNoteAtom(targetNote.blocks, atom);
    if (atom && !atomTarget) return;
    if (isMeWikiManualNote(targetNote)) {
      setManualOpen(true);
      browseSidebar("manual");
    } else browseSidebar(getNoteLibrary(targetNote) === "foundation" ? "foundations" : "notes");
    setContentTarget(
      ref.blockId
        ? {
            noteId: ref.noteId,
            formulaId: ref.blockId,
            linkedBlock: ref.linkedBlock,
            ...(headingId ? { headingId } : {}),
            ...(atom ? { atom } : {}),
          }
        : null,
    );
    const path = atomTarget?.path ?? location?.path ?? [];
    if (path.length)
      setExampleTabs((current) => ({
        ...current,
        ...Object.fromEntries(
          path.flatMap(owner => "exampleBlockId" in owner ? [[owner.exampleBlockId, owner.tabId]] : []),
        ),
      }));
    const section = location?.path.length
      ? targetNote.blocks.find(
          (block) => block.id === researchContainerId(location.path[0]),
        )?.section
      : location?.block.section;
    if (section) setDrawers((current) => ({ ...current, [section]: true }));
    else if (ref.blockId) revealDerivation();
    onChange(
      patchTheoryMapView(openLibraryNote(latestState.current, ref.noteId, !keepFilters), { open: false }),
    );
  };
  const entryApplied = useRef(false);
  const openEntryTarget = useEffectEvent((target: TheoryReference) => {
    setReading(current => selectReadingPrimary(current, target.noteId));
    openContent({ ...target, linkedBlock: true }, undefined, true);
  });
  useLayoutEffect(() => {
    if (!workspace.entryTarget || entryApplied.current) return;
    entryApplied.current = true;
    openEntryTarget(workspace.entryTarget);
  }, [workspace.entryTarget]);
  const closeOutline = () => {
    if (rightPeek) { closeEdgePanel(true); return; }
    const target = recipeActive && recipeInspection?.target.isConnected ? recipeInspection.target : null;
    restoreOutlineToggleFocus.current = !target;
    setOutlineCollapsed(true);
    target?.focus({ preventScroll: true });
  };
  const openAiPanel = () => {
    closeEdgePanel();
    if (settingsBusy || workspace.switching || pendingDeleteNote) return;
    if (settingsSection) closeSettings();
    if (aiPlacement.mode === 'right') { revealSidebar('right'); setAiDockActive(true); }
    setAiPanelVisibility('visible');
    setAiActivation({ id: crypto.randomUUID() });
  };
  const attachAiContent = (attachment: AiComposerAttachment, anchor?: AiPanelActivation['anchor']) => {
    closeEdgePanel();
    setImportError('');
    setAiSelectionRequest(attachment);
    setAiActivation({ id: attachment.id, anchor });
    setAiPanelVisibility('visible');
    if (aiPlacement.mode === 'right') { revealSidebar('right'); setAiDockActive(true); }
  };
  const attachAiSelection = (selection: AiTextSelection, anchor: AiPanelActivation['anchor']) => attachAiContent({ id: crypto.randomUUID(), selection }, anchor);
  const sendBlockToAi = (blockId: string) => {
    if (workspace.switching || library.busy || library.status === 'loading') return;
    attachAiContent({ id: crypto.randomUUID(), libraryId: workspace.profile.id, reference: aiBlockReference(note.id, blockId) });
  };
  const copyBlockMarkdown = async (blockId: string) => {
    const snapshot = library.controller.getSnapshot().notebook;
    const owner = snapshot.notes.find(item => item.id === note.id);
    const block = owner && findResearchBlock(owner.blocks, blockId)?.block;
    const markdown = block ? researchBlockClipboardMarkdown(snapshot, note.id, block, id => {
      try { return exampleTabs[id] ?? localStorage.getItem(researchExampleTabStorageKey(id)); }
      catch { return exampleTabs[id]; }
    }) : "";
    if (!markdown.trim()) throw new Error(t("此内容块没有可复制的 Markdown。"));
    try { await navigator.clipboard.writeText(markdown); }
    catch { throw new Error(t("复制失败，请允许浏览器访问剪贴板后重试。")); }
  };
  const copyResearchBlock = useCallback((noteId: string, blockId: string, clipboard?: DataTransfer) => {
    const snapshot = library.controller.getSnapshot().notebook;
    const owner = snapshot.notes.find(item => item.id === noteId);
    const block = owner && findResearchBlock(owner.blocks, blockId)?.block;
    if (!block) throw new Error(t("找不到要复制的内容块。"));
    const token = crypto.randomUUID();
    const write = (data: DataTransfer) => {
      data.setData("text/plain", researchBlockClipboardMarkdown(snapshot, noteId, block));
      data.setData("application/x-mewiki-content-block", token);
    };
    if (clipboard) write(clipboard);
    else {
      const copy = (event: ClipboardEvent) => {
        if (!event.clipboardData) return;
        write(event.clipboardData);
        event.preventDefault();
        event.stopPropagation();
      };
      document.addEventListener("copy", copy, true);
      try { document.execCommand("copy"); }
      finally { document.removeEventListener("copy", copy, true); }
    }
    setCopiedResearchBlock({ libraryId: workspace.profile.id, token, block: cloneResearchBlock(block) });
  }, [library.controller, workspace.profile.id]);
  const pasteResearchBlock = useCallback(async (noteId: string, adjacentBlockId?: string, replaceBlank = false) => {
    const clipboard = copiedResearchBlock;
    if (!clipboard || clipboard.libraryId !== workspace.profile.id) throw new Error(t("当前资料库没有可粘贴的内容块。"));
    const current = library.controller.getSnapshot().notebook;
    if (current.view !== "notes" && current.view !== "foundations") throw new Error(t("请先打开要粘贴到的笔记。"));
    const owner = current.notes.find(item => item.id === noteId);
    const adjacent = owner && adjacentBlockId ? findResearchBlock(owner.blocks, adjacentBlockId) : undefined;
    if (!owner || (adjacentBlockId && !adjacent)) throw new Error(t("无法定位要粘贴内容块的位置。"));
    const block = cloneResearchBlock(clipboard.block);
    block.section = adjacent?.container ? undefined : adjacent?.block.section;
    let next: ResearchNotebookState;
    if (replaceBlank && adjacent?.block.type === "paragraph" && !adjacent.block.text.trim()) {
      next = updateResearchNote(current, noteId, { blocks: updateResearchBlockTree(owner.blocks, adjacent.block.id, () => block) });
    } else if (adjacent) {
      next = insertResearchBlock(current, noteId, block, adjacent.siblings[adjacent.index + 1]?.id, adjacent.container);
    } else {
      next = insertResearchBlock(current, noteId, block);
    }
    if (next === current) throw new Error(t("粘贴内容块失败，请重试。"));
    for (const inserted of flattenResearchBlocks([block])) {
      for (const reference of blockContentReferences(inserted)) {
        const error = noteEmbedSelectionError(next.notes, { noteId, blockId: inserted.id }, reference, false);
        if (error) throw new Error(error);
      }
    }
    insertedBlockRef.current = block.id;
    setBlockClipboardStatus(t("已粘贴内容块"));
    onChange(next);
  }, [copiedResearchBlock, library.controller, onChange, workspace.profile.id]);
  useEffect(() => {
    if (!showingNotes || state.theoryMaps?.noteViewOpen || workspace.switching || library.busy) return;
    const destination = (event: ClipboardEvent) => {
      if (event.defaultPrevented || !(event.target instanceof HTMLElement)) return;
      const target = event.target;
      const pane = target.closest<HTMLElement>("[data-reading-note-id]");
      const noteId = pane?.dataset.readingNoteId;
      if (!pane || !noteId || (pane.dataset.readingPaneId === "primary" ? readOnly : !pane.classList.contains("is-editing")) ||
          target.closest("input, select, textarea:not(.research-markdown-source), [popover], [role=dialog], .research-formula-interactive-expression, .research-formula-tex-editor, .research-media-block, .research-table-cell-editor")) return;
      return { target, pane, noteId, block: target.closest<HTMLElement>(".research-note-block") };
    };
    const copy = (event: ClipboardEvent) => {
      const dest = destination(event);
      const id = dest?.block?.dataset.blockId;
      if (!dest || !id || dest.block?.dataset.blockActionsActive !== "true" || !event.clipboardData ||
          window.getSelection()?.isCollapsed === false ||
          dest.target instanceof HTMLTextAreaElement && dest.target.selectionStart !== dest.target.selectionEnd) return;
      try {
        copyResearchBlock(dest.noteId, id, event.clipboardData);
        event.preventDefault();
        setBlockClipboardStatus(t("已复制内容块"));
      } catch (problem) { setBlockClipboardStatus(problem instanceof Error ? localizeError(problem.message) : t("找不到要复制的内容块。")); }
    };
    const paste = (event: ClipboardEvent) => {
      const dest = destination(event);
      if (!dest || !copiedResearchBlock || copiedResearchBlock.libraryId !== workspace.profile.id ||
          event.clipboardData?.getData("application/x-mewiki-content-block") !== copiedResearchBlock.token) return;
      const id = dest.block?.dataset.blockId;
      if (!id && !dest.target.closest(".research-note-page")) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && dest.block?.contains(active) &&
          (active.isContentEditable || active instanceof HTMLTextAreaElement)) dest.block.focus({ preventScroll: true });
      event.preventDefault();
      event.stopPropagation();
      void pasteResearchBlock(dest.noteId, id, true).catch(problem =>
        setBlockClipboardStatus(problem instanceof Error ? localizeError(problem.message) : t("粘贴内容块失败，请重试。")));
    };
    window.addEventListener("copy", copy);
    window.addEventListener("paste", paste, true);
    return () => {
      window.removeEventListener("copy", copy);
      window.removeEventListener("paste", paste, true);
    };
  }, [copiedResearchBlock, copyResearchBlock, library.busy, pasteResearchBlock, readOnly, showingNotes, state.theoryMaps?.noteViewOpen, workspace.profile.id, workspace.switching]);
  const hideAiPanel = () => {
    if (aiPlacement.mode === 'right') {
      if (mobile) closeEdgePanel();
      else setOutlineCollapsed(aiPlacement.outlineCollapsed);
    }
    setAiPanelVisibility('hidden');
    setAiSelectionRequest(undefined);
    requestAnimationFrame(() => {
      if (aiToggleRef.current?.getClientRects().length && !aiToggleRef.current.closest('[inert]')) aiToggleRef.current.focus({ preventScroll: true });
    });
  };
  const selectRecipePanel = (active: boolean) => {
    setAiDockActive(false);
    setWorkspaceTabsActive(false);
    setRecipeActive(active);
  };
  const toggleAiDock = () => {
    closeEdgePanel();
    if (aiPlacement.mode === 'right') {
      if (!mobile) setOutlineCollapsed(aiPlacement.outlineCollapsed);
      setAiPlacement(current => ({ ...current, mode: 'floating' }));
    } else {
      setAiPlacement({ mode: 'right', outlineCollapsed });
      revealSidebar('right'); setAiDockActive(true);
    }
    setAiActivation({ id: crypto.randomUUID() });
  };
  const finishRightNavigation = () => {
    closeEdgePanel();
    if (!mobile && (notebookShell.current?.getBoundingClientRect().width ?? window.innerWidth) < 1000)
      setOutlineCollapsed(true);
  };
  const navigateOutline = (heading: ResearchOutlineHeading) => {
    finishRightNavigation();
    if (activeReadingPane && activeReadingPane.id !== "primary")
      setReadingTarget({
        paneId: activeReadingPane.id,
        target: { blockId: heading.blockId, headingId: heading.id },
      });
    else openContent({ noteId: note.id, blockId: heading.blockId }, heading.id);
  };
  const openFormula = (address: FormulaAddress) => {
    if (findResearchFormula(state, address))
      openContent({ noteId: address.noteId, blockId: address.formulaId });
  };
  const openRightPanelFormula = (address: FormulaAddress) => {
    finishRightNavigation();
    openFormula(address);
  };
  const openRecipeFormula = (address: FormulaAddress) => {
    const paneId = recipeInspection?.paneId;
    if (
      showingNotes &&
      paneId &&
      paneId !== "primary" &&
      synchronizedReading.panes.some((pane) => pane.id === paneId)
    ) {
      finishRightNavigation();
      openLinkedNote(paneId, address.noteId, address.formulaId);
    } else openRightPanelFormula(address);
  };
  const recipePanel = recipeInspection ? (
    <VariableRecipePanel
      key={recipeInspection.key}
      state={state}
      owner={recipeInspection.owner}
      part={recipeInspection.part}
      onOpenFormula={openRecipeFormula}
    />
  ) : (
    <p className="research-outline-empty">
      {t("尚未选择变量。")}<span>
        {t("点击公式中的变量，再选择“逐层查看变量配方”，即可从这里查看输入与来源。")}</span>
    </p>
  );
  const noteReferenced = state.notes.some(
    (other) => other.id !== note.id && noteBasisIds(other).includes(note.id),
  );

  const setNote = (patch: Partial<Pick<typeof note, "title" | "blocks">>) =>
    onChange(updateResearchNote(latestState.current, note.id, patch));

  const addBlock = async (
    type: ResearchContentType,
    adjacentBlockId?: string,
    position: BlockInsertPosition = "above",
    targetArea?: TheoryContentArea,
    targetContainer?: ResearchBlockContainer,
    { provider, calloutFormat, noteEmbed, decorationKind, diagramMode }: BlockInsertOptions & { noteEmbed?: ResearchNoteEmbedBlock } = {},
  ) => {
    if (type === "evidence" && !citation) return;
    if (type === 'noteEmbed' && !noteEmbed) {
      setNoteEmbedInsertion({ noteId: note.id, blockId: crypto.randomUUID(), adjacentBlockId, position, area: targetArea, container: targetContainer });
      return;
    }
    let external = null;
    if (type === "external") {
      if (!provider) return;
      externalInsertion.current?.abort();
      const controller = new AbortController();
      externalInsertion.current = controller;
      external = await integration.chooseContent(provider, controller.signal);
      if (externalInsertion.current === controller)
        externalInsertion.current = null;
      if (!external || controller.signal.aborted) return;
    }
    const current = latestState.current;
    const currentNote = current.notes.find((item) => item.id === note.id);
    if (
      !currentNote ||
      current.activeNoteId !== state.activeNoteId ||
      current.view !== state.view
    )
      return;
    let beforeBlockId = adjacentBlockId;
    let container = targetContainer;
    const adjacent = adjacentBlockId
      ? findResearchBlock(currentNote.blocks, adjacentBlockId)
      : undefined;
    if (adjacentBlockId) {
      if (!adjacent) return;
      container = adjacent.container;
      if (position === "below")
        beforeBlockId = adjacent.siblings[adjacent.index + 1]?.id;
    }
    if (!adjacentBlockId && targetArea && !container)
      beforeBlockId = sectionInsertionBefore(currentNote.blocks, targetArea);
    const block: ResearchNotebookBlock | null = type === "decoration"
      ? createResearchDecoration(crypto.randomUUID(), decorationKind)
      : type === "diagram" && diagramMode === "megraph"
      ? createGraphDiagram(crypto.randomUUID())
      : noteEmbed ?? (
      type === "external" && external
        ? { id: crypto.randomUUID(), type: "external" as const, ...external }
        : createResearchContentBlock(type, citation));
    if (!block) return;
    if (block.type === "callout" && calloutFormat) {
      block.title = calloutFormat.title;
      if (calloutFormat.subtitle) block.subtitle = { ...calloutFormat.subtitle };
      block.text = calloutFormat.text;
      block.appearance = { ...calloutFormat.appearance };
    }
    const section = container
      ? undefined
      : (targetArea ?? adjacent?.block.section);
    if (section && section !== "derivation") block.section = section;
    const next = insertResearchBlock(
      current,
      note.id,
      block,
      beforeBlockId,
      container,
    );
    if (next === current) return;
    if (noteEmbed) {
      const error = noteEmbedSelectionError(next.notes, { noteId: note.id, blockId: noteEmbed.id }, noteEmbed);
      if (error) { setBlockConversionError({ noteId: note.id, text: error }); return; }
    }
    insertedBlockRef.current = block.id;
    onChange(next);
  };

  const containsReferencedFormula = (blocks: ResearchNotebookBlock[], ownerNoteId = note.id, notebook = state) => {
    const consumers = notebook === state ? formulaConsumerIndex : createResearchFormulaConsumerIndex(notebook);
    return hasExternalFormulaConsumer(blocks, ownerNoteId, consumers);
  };
  const blockConversionIssue = (block: ResearchNotebookBlock) => {
    if (block.type !== "formula" && block.type !== "noteEmbed" && block.type !== "examples" && block.type !== "callout") return;
    const contents = flattenResearchBlocks([block]);
    if (contents.some(item => item.type === "callout" && item.blocks?.length))
      return t("请先移出提示块内的内容，再更改类型");
    if (contents.some(
      (child) =>
        child.type === 'noteEmbed' || child.type === "formula" &&
        (formulaConsumerIndex({ noteId: note.id, formulaId: child.id })
          .length > 0 ||
          child.parts?.some((part) => part.type === "symbol" && part.source)),
    )) return t("该公式仍存在来源关联，解除关联后才能更改类型");
  };

  const changeBlockType = (blockId: string, type: ResearchContentType) => {
    const current = findResearchBlock(note.blocks, blockId)?.block;
    if (!current || researchContentType(current) === type) return;
    if (blockConversionIssue(current)) return;
    const evidence = citation && {
      runId: citation.runId,
      runTitle: citation.runTitle,
      time: citation.time,
      loopId: citation.loopId,
      packetId: citation.packetId,
      eventLabel: citation.eventLabel,
    };
    let replacement: ResearchNotebookBlock | null;
    try {
      replacement = convertResearchBlockType(current, type, evidence);
    } catch (cause) {
      setBlockConversionError({
        noteId: note.id,
        text:
          cause instanceof Error
            ? cause.message
            : "内容转换失败，原内容已保留。",
      });
      return;
    }
    if (!replacement || replacement === current) return;
    setBlockConversionError(null);
    insertedBlockRef.current = blockId;
    setNote({
      blocks: updateResearchBlockTree(note.blocks, blockId, () => replacement),
    });
  };

  const patchNoteBlock = (noteId: string, blockId: string, patch: Record<string, unknown>, newSymbol?: ResearchSymbolEntry) => {
    // A blur and a settings commit can run before React renders the first change.
    const current = ensureTheoryMaps(controller.getSnapshot().notebook);
    const currentNote = current.notes.find(item => item.id === noteId);
    if (!currentNote) return;
    // A different window can replace a block while keeping its stable ID.
    const original = state.notes === current.notes ? currentNote : state.notes.find(item => item.id === noteId);
    if (!original) return;
    const blocks = updateResearchBlockTree(currentNote.blocks, blockId, block => {
      if (original.blocks !== currentNote.blocks && findResearchBlock(original.blocks, blockId)?.block.type !== block.type) return block;
      return { ...block, ...patch } as ResearchNotebookBlock;
    });
    if (blocks === currentNote.blocks) return;
    const base = newSymbol ? addSymbolEntry(current, newSymbol) : current;
    if (newSymbol && base === current) return;
    const next = updateResearchNote(base, noteId, { blocks });
    latestState.current = next;
    onChange(next);
  };
  const patchBlock = (blockId: string, patch: Record<string, unknown>) => patchNoteBlock(note.id, blockId, patch);
  const insertReadingBlock = async (ownerNoteId: string, adjacentBlockId: string, position: BlockInsertPosition, type: ResearchContentType, options?: BlockInsertOptions, container?: ResearchBlockContainer) => {
    if (type === "evidence" && !citation) return;
    if (type === "noteEmbed") {
      setNoteEmbedInsertion({ noteId: ownerNoteId, blockId: crypto.randomUUID(), adjacentBlockId, position, container });
      return;
    }
    let external: Awaited<ReturnType<typeof integration.chooseContent>> = null;
    if (type === "external") {
      if (!options?.provider) return;
      external = await integration.chooseContent(options.provider, new AbortController().signal);
      if (!external) return;
    }
    const current = latestState.current;
    const owner = current.notes.find(item => item.id === ownerNoteId);
    const location = owner && findResearchBlock(owner.blocks, adjacentBlockId);
    if (!owner || !location) return;
    const beforeId = position === "below" ? location.siblings[location.index + 1]?.id : adjacentBlockId;
    const block: ResearchNotebookBlock | null = type === "decoration"
      ? createResearchDecoration(crypto.randomUUID(), options?.decorationKind)
      : type === "diagram" && options?.diagramMode === "megraph"
      ? createGraphDiagram(crypto.randomUUID())
      : type === "external" && external
      ? { id: crypto.randomUUID(), type: "external", ...external }
      : createResearchContentBlock(type, citation);
    if (!block) return;
    if (block.type === "callout" && options?.calloutFormat) {
      block.title = options.calloutFormat.title;
      if (options.calloutFormat.subtitle) block.subtitle = { ...options.calloutFormat.subtitle };
      block.text = options.calloutFormat.text;
      block.appearance = { ...options.calloutFormat.appearance };
    }
    const next = insertResearchBlock(current, ownerNoteId, block, beforeId, container ?? location.container);
    if (next !== current) onChange(next);
  };
  const insertReadingNoteEmbed = (pending: NonNullable<typeof noteEmbedInsertion>, selection: ResearchNoteEmbedBlock) => {
    const current = latestState.current;
    const owner = current.notes.find(item => item.id === pending.noteId);
    const location = owner && pending.adjacentBlockId ? findResearchBlock(owner.blocks, pending.adjacentBlockId) : undefined;
    if (!owner) return;
    const container = pending.container ?? location?.container;
    const beforeId = pending.position === "below" ? location?.siblings[location.index + 1]?.id : pending.adjacentBlockId;
    const next = insertResearchBlock(current, pending.noteId, selection, beforeId, container);
    if (next !== current) onChange(next);
  };
  const changeReadingBlockType = (ownerNoteId: string, blockId: string, type: ResearchContentType) => {
    const current = latestState.current;
    const owner = current.notes.find(item => item.id === ownerNoteId);
    const location = owner && findResearchBlock(owner.blocks, blockId);
    if (!owner || !location || researchContentType(location.block) === type) return;
    const contents = flattenResearchBlocks([location.block]);
    if (contents.some(item => item.type === "callout" && item.blocks?.length) || contents.some(item => item.type === "noteEmbed")) return;
    const consumers = current === state ? formulaConsumerIndex : createResearchFormulaConsumerIndex(current);
    if (contents.some(item => item.type === "formula" && (consumers({ noteId: ownerNoteId, formulaId: item.id }).length > 0 || item.parts?.some(part => part.type === "symbol" && part.source)))) return;
    let replacement: ResearchNotebookBlock | null;
    try { replacement = convertResearchBlockType(location.block, type, citation && { runId: citation.runId, runTitle: citation.runTitle, time: citation.time, loopId: citation.loopId, packetId: citation.packetId, eventLabel: citation.eventLabel }); }
    catch { return; }
    if (replacement) onChange(updateResearchNote(current, ownerNoteId, { blocks: updateResearchBlockTree(owner.blocks, blockId, () => replacement!) }));
  };
  const copyReadingBlockMarkdown = async (ownerNoteId: string, blockId: string) => {
    const current = latestState.current;
    const block = current.notes.find(item => item.id === ownerNoteId)?.blocks && findResearchBlock(current.notes.find(item => item.id === ownerNoteId)!.blocks, blockId)?.block;
    const markdown = block ? researchBlockClipboardMarkdown(current, ownerNoteId, block, id => exampleTabs[id]) : "";
    if (!markdown.trim()) throw new Error(t("此内容块没有可复制的 Markdown。"));
    await navigator.clipboard.writeText(markdown);
  };
  const sendReadingBlockToAi = (ownerNoteId: string, blockId: string) => attachAiContent({ id: crypto.randomUUID(), libraryId: workspace.profile.id, reference: aiBlockReference(ownerNoteId, blockId) });
  const insertMediaAfter = (
    ownerNoteId: string,
    blockId: string | undefined,
    blocks: MediaBlock[],
    container?: ResearchBlockContainer,
  ) => {
    let current = latestState.current;
    const owner = current.notes.find((item) => item.id === ownerNoteId);
    if (!owner) return;
    const location = blockId
      ? findResearchBlock(owner.blocks, blockId)
      : undefined;
    if (blockId && !location) return;
    if (container && !getResearchBlockContainer(owner.blocks, container)) return;
    const beforeId = location?.siblings[location.index + 1]?.id;
    for (const block of blocks)
      current = insertResearchBlock(
        current,
        ownerNoteId,
        location?.block.section
          ? { ...block, section: location.block.section }
          : block,
        beforeId,
        location?.container ?? container,
      );
    onChange(current);
  };
  const insertLibraryImage = (ownerNoteId: string, image: ResearchLibraryImage, target?: Element) => {
    const zone = target?.closest<HTMLElement>("[data-research-drop-area]");
    const container = zone ? researchBlockDropContainer(zone) : undefined;
    const nearestBlock = target?.closest<HTMLElement>("[data-block-id]");
    const blockId = !zone || (nearestBlock && zone.contains(nearestBlock)) ? nearestBlock?.dataset.blockId : undefined;
    const area = zone?.dataset.researchDropArea;
    const section = area === "given" || area === "conclusion" || area === "derivation" ? area : undefined;
    insertMediaAfter(ownerNoteId, blockId, [{
      id: crypto.randomUUID(), type: "media", kind: "image", alt: image.name,
      ...researchLibraryImageSources(image), ...(section ? { section } : {}),
    }], container);
  };
  const acceptLibraryImageDrop = (event: DragEvent<HTMLElement>, ownerNoteId: string) => {
    event.preventDefault();
    event.stopPropagation();
    const live = library.controller.getSnapshot();
    if (live.busy || live.status === "loading" || workspace.switching) return;
    const image = readResearchImageDrag(event.dataTransfer, workspace.profile.id, live.notebook.imageLibrary);
    if (image) insertLibraryImage(ownerNoteId, image, event.target instanceof Element ? event.target : undefined);
  };
  const acceptNoteMedia = async (files: File[], target: HTMLElement | null) => {
    if (
      readOnly ||
      library.busy ||
      library.status === "loading" ||
      mediaImportOperation.current ||
      !files.length
    )
      return;
    const abort = new AbortController();
    mediaImportOperation.current = abort;
    const noteId = note.id;
    const zone = target?.closest<HTMLElement>("[data-research-drop-area]");
    const container = zone ? researchBlockDropContainer(zone) : undefined;
    const nearestBlockId =
      target?.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
    const blockId = container && nearestBlockId === researchContainerId(container) ? undefined : nearestBlockId;
    const directory = library.directory;
    const imported: MediaBlock[] = [];
    setImportError("");
    try {
      for (const [index, file] of files.entries()) {
        setMediaImportStatus({
          noteId,
          directory,
          text: `正在保存媒体 ${index + 1}/${files.length}…`,
        });
        const media = await importResearchMediaBlock(file, directory, abort.signal);
        abort.signal.throwIfAborted();
        if (library.controller.getSnapshot().directory !== directory)
          throw new Error("资料库目录已更改，请在新目录中重新插入媒体。");
        imported.push({
          id: crypto.randomUUID(),
          type: "media",
          ...media,
          alt: file.name,
        });
      }
    } catch (cause) {
      if (!abort.signal.aborted)
        setImportError(
          cause instanceof Error ? cause.message : "媒体保存失败。",
        );
    } finally {
      if (
        !abort.signal.aborted &&
        library.controller.getSnapshot().directory === directory &&
        imported.length
      )
        insertMediaAfter(noteId, blockId, imported, container);
      if (mediaImportOperation.current === abort) {
        setMediaImportStatus(null);
        mediaImportOperation.current = null;
      }
    }
  };

  const deleteBlock = (
    block: ResearchNotebookBlock,
    focusOnCancel?: HTMLElement,
    ownerNoteId = note.id,
    focusAfterDelete = saveFocus.current,
  ) => {
    if (containsReferencedFormula([block], ownerNoteId)) return;
    const undoScope = JSON.stringify([library.directory, ownerNoteId]);
    const removeBlock = () => {
      const snapshot = controller.getSnapshot();
      if (snapshot.busy || snapshot.directory !== library.directory) return;
      const current = ensureTheoryMaps(snapshot.notebook);
      const currentNote = current.notes.find((item) => item.id === ownerNoteId);
      const location = currentNote && findResearchBlock(currentNote.blocks, block.id);
      if (!location || containsReferencedFormula([location.block], ownerNoteId, current)) return;
      const next = removeResearchBlock(current, ownerNoteId, block.id);
      if (next === current) return;
      const { siblings, index, container } = location;
      const deletion = {
        block: location.block,
        container,
        index,
        previousId: siblings[index - 1]?.id,
        nextId: siblings[index + 1]?.id,
      };
      setBlockUndoError(null);
      setRemovedBlocks((history) => ({
        ...history,
        [undoScope]: [...(history[undoScope] ?? []).slice(-49), deletion],
      }));
      focusAfterDelete?.focus({ preventScroll: true });
      onChange(next);
    };
    if (block.type === "formula") {
      removeBlock();
      return;
    }
    const summary = block.type === "decoration"
      ? block.kind === "pageBreak" ? t("分页符") : t("空白块")
      : block.type === "examples"
        ? t`标签页组及其中的 ${block.tabs.length} 个标签和全部内容`
        : block.type === "callout" && block.blocks?.length
          ? t`提示块及其中的 ${block.blocks.length} 个子内容块`
        : block.type === "evidence"
          ? t`回放证据“${block.runTitle}”`
          : block.type === "list"
            ? t`列表“${block.items.join("、").slice(0, 80) || t("空白内容")}”`
            : "text" in block
              ? t`内容块“${block.text.trim().slice(0, 80) || t("空白内容")}”`
              : t("此公式或内容块");
    confirmDelete(
      {
        title: t("删除内容块"),
        description: t`确定删除${summary}吗？`,
        focusOnCancel,
      },
      removeBlock,
    );
  };
  const commitText = (
    blockId: string,
    text: string,
    focusOnCancel?: HTMLElement,
  ) => {
    const current = latestState.current;
    const currentNote = current.notes.find((item) => item.id === note.id);
    const block =
      currentNote && findResearchBlock(currentNote.blocks, blockId)?.block;
    const next = commitResearchTextBlock(current, note.id, blockId, text);
    const nextNote = next.notes.find((item) => item.id === note.id);
    if (block && nextNote && !findResearchBlock(nextNote.blocks, blockId)) {
      deleteBlock(block, focusOnCancel);
      return false;
    }
    onChange(next);
    return true;
  };

  const setContentArea = (blockId: string, area: TheoryContentArea) => {
    if (area !== "derivation")
      setDrawers((current) => ({ ...current, [area]: true }));
    else revealDerivation();
    onChange(setTheoryBlockSection(state, note.id, blockId, area));
  };

  const blockDrag = useResearchBlockDrag({
    pageRef,
    enabled:
      state.open &&
      showingNotes &&
      !emptyLibrary &&
      !readOnly &&
      !state.theoryMaps?.noteViewOpen,
    noteId: note.id,
    blocks: note.blocks,
    onMove: (blockIds, target) => {
      const current = latestState.current;
      const next = moveResearchBlocks(current, note.id, blockIds, target);
      if (next === current) return false;
      if (target.area === "derivation") revealDerivation();
      onChange(next);
      return true;
    },
    onRevealArea: (area) =>
      setDrawers((current) =>
        current[area] ? current : { ...current, [area]: true },
      ),
    onRevealExample: ({ exampleBlockId, tabId }) =>
      setExampleTabs((current) =>
        current[exampleBlockId] === tabId
          ? current
          : { ...current, [exampleBlockId]: tabId },
      ),
  });

  const createNote = (targetLibrary: ResearchNoteLibrary = currentNoteLibrary(state), folderId?: string) => {
    const next = prepareLibraryNote(
      { ...createResearchNote(""), ...(folderId ? { folderId } : {}) },
      targetLibrary,
    );
    setReadOnly(false);
    onChange(
      openLibraryNote({
        ...state,
        notes: [...state.notes, next],
      }, next.id),
    );
  };

  const deleteNote = () => {
    if (state.notes.length <= 1 || noteReferenced) return;
    setPendingDeleteNoteId(note.id);
  };

  const noteExport = useNoteExport(controller, note);

  const openInNewPage = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("page", "research-notebook");
    window.open(url.toString(), "_blank", "noopener,noreferrer");
  };

  const importNote = async (event: FormEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const title = file.name.replace(/\.md$/i, "") || t("导入研究笔记");
    try {
      const source = await file.text();
      const parsed = parseResearchMarkdown(source, title);
      const imported = {
        ...parsed,
        library: parsed.library ?? currentNoteLibrary(state),
      };
      setImportError("");
      setReadOnly(false);
      onChange(
        openLibraryNote(
          { ...state, notes: [...state.notes, imported] },
          imported.id,
        ),
      );
    } catch (error) {
      setImportError(
        error instanceof Error
          ? error.message
          : "无法导入笔记，请检查文件内容。",
      );
    } finally {
      input.value = "";
    }
  };

  // Unchanged rows skip rendering, but their handlers always need the latest
  // committed workspace. Values affecting appearance remain explicit row props.
  const actions: ResearchRowActions = {
    getHandle: blockDrag.getHandle, setContentArea, changeBlockType, copyBlockMarkdown, sendBlockToAi, deleteBlock, commitText,
    insert: (id, type, position, options) => addBlock(type, id, position, undefined, undefined, options),
    copyLink: id => copyNoteDestination({ libraryId: workspace.profile.id, noteId: note.id, blockId: id }),
    copy: id => copyResearchBlock(note.id, id),
    paste: id => pasteResearchBlock(note.id, id),
  };
  const rowActions = useRef(actions);
  useLayoutEffect(() => { rowActions.current = actions; });
  const activeContainer = blockDrag.indicator?.target.container;
  const renderBlock = (
    block: ResearchNotebookBlock,
    container?: ResearchBlockContainer,
  ): ReactNode => (
    <ResearchNotebookRow key={block.id} block={block} actions={rowActions} menus={blockInsertionMenus}
      readOnly={readOnly} headings={headingsByBlock.get(block.id)}
      target={contentTarget?.noteId === note.id && contentTarget.formulaId === block.id && !contentTarget.headingId}
      dragging={blockDrag.activeIds.includes(block.id)}
      selected={blockDrag.selectedIds.includes(block.id)} selecting={blockDrag.selecting}
      canChangeArea={isFoundation && !container} canInsertEvidence={!!citation}
      canPasteBlock={copiedResearchBlock?.libraryId === workspace.profile.id}
      conversionIssue={readOnly ? undefined : blockConversionIssue(block)}
      protectedFormula={!readOnly && containsReferencedFormula([block])}
    >
      {block.type !== "heading" && block.type !== "paragraph" && block.type !== "markdown" && block.type !== "list" && <>
      {block.type === "decoration" && <ResearchDecorationBlock block={block} readOnly={readOnly} onPatch={patch => patchBlock(block.id, patch)} />}
      {block.type === "callout" && (
        <ResearchCallout
          block={block}
          onComplete={() =>
            calloutInsertionMenus.current.get(block.id)?.insertBelow()
          }
          readOnly={readOnly}
          onPatch={(patch) => patchBlock(block.id, patch)}
          activeDropTarget={activeContainer && "calloutBlockId" in activeContainer && activeContainer.calloutBlockId === block.id}
          renderBlocks={blocks => (blocks.length > 0 || !readOnly) &&
            <div className={"research-note-blocks" + (readOnly ? "" : " research-note-blocks-with-controls")}>
              {blocks.map(child => renderBlock(child, { calloutBlockId: block.id }))}
              {!readOnly && <div className="research-note-insert-tail">
                <ResearchBlockInsert
                  ref={handle => {
                    if (handle) calloutInsertionMenus.current.set(block.id, handle);
                    else calloutInsertionMenus.current.delete(block.id);
                  }}
                  atEnd
                  canInsertEvidence={!!citation}
                  insertionLabel={t("在提示块中插入")}
                  onInsert={(type, _position, options) =>
                    addBlock(type, undefined, "above", undefined, { calloutBlockId: block.id }, options)
                  }
                />
              </div>}
            </div>
          }
        />
      )}
      {block.type === "media" && (
        <ResearchMediaBlock
          key={`${note.id}:${block.id}:${library.directory ?? "browser"}`}
          block={block}
          readOnly={readOnly}
          onPatch={(patch) => patchBlock(block.id, patch)}
          onInsertAfter={(blocks) =>
            insertMediaAfter(note.id, block.id, blocks)
          }
          onCancelEmpty={() =>
            onChange(
              removeResearchBlock(latestState.current, note.id, block.id),
            )
          }
          onOpenStorage={() => openSettings("storage")}
        />
      )}
      {block.type === "bookmark" && (
        <ResearchBookmarkBlock
          key={`${note.id}:${block.id}`}
          block={block}
          readOnly={readOnly}
          onPatch={(patch) => patchBlock(block.id, patch)}
        />
      )}
      {isResearchRichBlock(block) && (
        <ResearchRichBlock
          key={`${note.id}:${block.id}:${library.directory ?? "browser"}`}
          block={block}
          readOnly={readOnly}
          onPatch={(patch) => patchBlock(block.id, patch)}
        />
      )}
      {block.type === "examples" && (
        <ResearchExamples
          block={block}
          readOnly={readOnly}
          onPatch={(patch) => patchBlock(block.id, patch)}
          selectedTabId={exampleTabs[block.id]}
          onSelect={(tabId) =>
            setExampleTabs((current) => ({ ...current, [block.id]: tabId }))
          }
          dropTabId={
            activeContainer && "exampleBlockId" in activeContainer && activeContainer.exampleBlockId === block.id
              ? activeContainer.tabId
              : undefined
          }
          canRemoveTab={(tab) => !containsReferencedFormula(tab.blocks)}
          renderBlocks={(blocks, owner) => (
            <div
              className="research-note-blocks research-note-blocks-with-controls"
              key={`${block.id}:${owner.tabId}`}
            >
              {blocks.map((child) => renderBlock(child, owner))}
              {!readOnly && (
                <div className="research-note-insert-tail">
                  <ResearchBlockInsert
                    atEnd
                    canInsertEvidence={!!citation}
                    insertionLabel={t("在标签页中插入")}
                    onInsert={(type, _position, options) =>
                      addBlock(
                        type,
                        undefined,
                        "above",
                        undefined,
                        owner,
                        options,
                      )
                    }
                  />
                  {!blocks.length && (
                    <button
                      type="button"
                      className="research-example-start"
                      onClick={() =>
                        addBlock(
                          "paragraph",
                          undefined,
                          "above",
                          undefined,
                          owner,
                        )
                      }
                    >
                      {t("点击编写此标签，或将内容块拖到这里…")}</button>
                  )}
                </div>
              )}
              {readOnly && !blocks.length && (
                <p className="research-example-empty">{t("此标签尚未填写。")}</p>
              )}
            </div>
          )}
        />
      )}
      {block.type === "formula" && (
        <ResearchFormulaComposer
          block={block}
          onComplete={() =>
            blockInsertionMenus.current.get(block.id)?.insertBelow()
          }
          state={state}
          owner={{
            noteId: note.id,
            formulaId: block.id,
          }}
          readOnly={readOnly}
          onOpenFormula={openFormula}
          onPatch={(patch, newSymbol) => patchNoteBlock(note.id, block.id, patch, newSymbol)}
        />
      )}
      {block.type === "evidence" && (
        <EvidenceBlock
          block={block}
          onComplete={() =>
            blockInsertionMenus.current.get(block.id)?.insertBelow()
          }
          readOnly={readOnly}
          onNote={(noteText) => patchBlock(block.id, { note: noteText })}
          onRemove={() => deleteBlock(block)}
        />
      )}
      {block.type === "external" && (
        <ExternalContentCard
          block={block}
          readOnly={readOnly}
          onNote={(noteText) => patchBlock(block.id, { note: noteText })}
          onReplace={(content) => patchBlock(block.id, { ...content })}
        />
      )}
      {block.type === 'noteEmbed' && <ResearchNoteEmbed block={block} ownerNoteId={note.id} state={state} readOnly={readOnly} onPatch={patch => patchBlock(block.id, patch)} />}
      </>}
    </ResearchNotebookRow>
  );

  const renderDrawerContent = (area: "given" | "conclusion") => (
    <div
      className="research-note-blocks research-note-blocks-with-controls"
      key={`${note.id}:${readOnly ? "read" : "edit"}:${area}`}
    >
      {areas[area].map((block) => renderBlock(block))}
      {(!readOnly || !areas[area].length) && (
        <div
          className={`research-note-insert-tail${!areas[area].length ? " research-theory-placeholder" : ""}`}
        >
          {!readOnly && (
            <ResearchBlockInsert
              atEnd
              canInsertEvidence={!!citation}
              insertionLabel={t`在${t(theoryAreaLabels[area])}中插入`}
              onInsert={(type, _position, options) =>
                addBlock(type, undefined, "above", area, undefined, options)
              }
            />
          )}
          {!areas[area].length && (
            <span className="research-theory-empty">
              {t("尚未设置")}{t(theoryAreaLabels[area])}
              {t("。编辑时可通过正文的内容块菜单指定，或在此添加内容。")}</span>
          )}
        </div>
      )}
    </div>
  );

  const toggleReadOnly = () => {
    setPendingDeleteNoteId(null);
    setReadOnly((current) => !current);
  };
  const widthAction: ResearchNoteMenuAction = {
    id: "note-width", label: t("笔记宽度"), icon: <MoveHorizontal size={15} />,
    onSelect: trigger => setWidthTrigger(trigger),
  };
  const saveAction: ResearchNoteMenuAction = {
    id: "save-note", label: t("保存修改"), icon: <Save size={15} />, onSelect: saveNow,
  };
  const saveButton = manualSave && (
    <button type="button" data-ui="icon-action" aria-label={saveAction.label} title={t("保存修改 · Ctrl/Cmd+S")}
      disabled={library.busy || workspace.switching} onClick={saveNow}>{saveAction.icon}</button>
  );
  const noteActions = (
    <div className="research-page-tools" role="toolbar" aria-label={t("笔记功能")}>
      <div className="research-page-tool-actions research-note-toolbar">
        {!emptyLibrary && (
          <>
            {isFoundation && !state.theoryMaps?.noteViewOpen && (
              <>
                <button
                  type="button"
                  data-ui="icon-action"
                  aria-label={t("平分并铺满条件与结论")}
                  title={t("平分并铺满条件与结论")}
                  onClick={() => {
                    setDrawersExiting(false);
                    fillEqually();
                  }}
                >
                  <Rows2 size={15} />
                </button>
                {middleCollapsed && (
                  <button
                    type="button"
                    data-ui="icon-action"
                    aria-label={t("显示推导过程")}
                    title={t("显示推导过程")}
                    onClick={revealDerivation}
                  >
                    <UnfoldVertical size={15} />
                  </button>
                )}
                <button
                  type="button"
                  data-ui="icon-action"
                  className="research-notebook-sections-toggle"
                  aria-label={drawersActive ? t("返回完整正文") : t("展开条件与结论")}
                  title={drawersActive ? t("返回完整正文") : t("展开条件与结论抽屉")}
                  aria-pressed={drawersActive}
                  onClick={toggleDrawers}
                >
                  {drawersActive ? <BookOpen size={15} /> : <Rows3 size={15} />}
                </button>
              </>
            )}
            {!state.theoryMaps?.noteViewOpen && (
              <button type="button" data-ui="icon-action" aria-label={widthAction.label} title={widthAction.label}
                aria-haspopup="dialog" aria-expanded={!!widthTrigger}
                onClick={event => widthTrigger ? setWidthTrigger(null) : widthAction.onSelect(event.currentTarget)}>
                {widthAction.icon}
              </button>
            )}
            {saveButton}
            <button
              type="button"
              data-ui="icon-action"
              className="research-notebook-mode-toggle"
              aria-label={readOnly ? t("切换为编辑模式") : t("切换为只读模式")}
              title={readOnly ? t("切换为编辑模式") : t("切换为只读模式")}
              onClick={toggleReadOnly}
            >
              {readOnly ? <Pencil size={15} /> : <Eye size={15} />}
            </button>
            {!readOnly && !state.theoryMaps?.noteViewOpen && (
              <>
                {canUndoBlockDeletion && (
                  <button type="button" data-ui="icon-action"
                    aria-label={t("撤销删除内容块")} title={t("撤销删除内容块 · Ctrl/Cmd+Z")}
                    onClick={undoBlockDeletion}>
                    <Undo2 size={15} />
                  </button>
                )}
                <button
                  type="button"
                  data-ui="icon-action"
                  aria-label={t("批量选择内容块")}
                  title={t("批量选择内容块；也可 Shift 连选、Ctrl/Cmd 多选")}
                  aria-pressed={blockDrag.selecting}
                  onClick={blockDrag.toggleSelection}
                >
                  <ListChecks size={15} />
                </button>
                {(blockDrag.selecting || blockDrag.selectedIds.length > 0) && (
                  <span className="research-block-selection-tools">
                    <span role="status">
                      {t("已选")} {blockDrag.selectedIds.length}  {t("项")}</span>
                    <button
                      type="button"
                      aria-label={t("取消内容块选择")}
                      onClick={blockDrag.clearSelection}
                    >
                      {t("取消")}</button>
                  </span>
                )}
              </>
            )}
          </>
        )}
      </div>
      <div className="research-page-map-tools" ref={setNoteMapTools} />
    </div>
  );

  const leftPanelControl = (
      <button
        type="button"
        data-ui="icon-action"
        className="research-notebook-sidebar-toggle research-sidebar-panel-toggle"
        aria-label={sidebarCollapsed ? t("展开笔记左侧面板") : t("收起笔记左侧面板")}
        title={sidebarCollapsed ? t("展开左侧面板") : t("收起左侧面板")}
        aria-expanded={!sidebarCollapsed}
        aria-controls="research-notebook-sidebar research-dictionary-sidebar research-term-dictionary-sidebar research-image-library-sidebar research-literature-sidebar research-theory-sidebar research-manual-sidebar"
        onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
      >
        {sidebarCollapsed ? (
          <ChevronsRight size={16} aria-hidden="true" />
        ) : (
          <ChevronsLeft size={16} aria-hidden="true" />
        )}
      </button>
  );

  const rightPanelControl = <button ref={element => {
      if (element && !element.closest('[aria-hidden="true"], [hidden], [inert]')) outlineToggleRef.current = element;
    }} type="button" data-ui="icon-action" className="research-outline-toggle research-sidebar-panel-toggle"
      aria-label={outlineCollapsed ? t`展开${rightPanelLabel}` : t`收起${rightPanelLabel}`}
      title={outlineCollapsed ? t`展开${rightPanelLabel}` : t`收起${rightPanelLabel}`}
      aria-expanded={!outlineCollapsed} aria-controls={aiDockSelected ? 'mewiki-ai-floating-panel' : workspaceTabsSelected ? 'research-workspace-tabs-panel' : 'research-note-outline'}
      onClick={() => { restoreOutlineToggleFocus.current = true; setOutlineCollapsed(current => !current); }}>
      {outlineCollapsed ? <ChevronsLeft size={16} aria-hidden="true" /> : <ChevronsRight size={16} aria-hidden="true" />}
    </button>;

  const compactActions: ResearchNoteMenuAction[] = compactHeader
    ? [
        widthAction,
        ...(manualSave ? [saveAction] : []),
        {
          id: "action-3", label: t("管理笔记标签"),
          icon: <Tags size={15} />,
          onSelect: (trigger) =>
            setMenuPanel({ noteId: note.id, panel: "tags", trigger }),
        },
        {
          id: "action-4", label: t("笔记元数据"),
          icon: <Info size={15} />,
          onSelect: (trigger) =>
            setMenuPanel({ noteId: note.id, panel: "metadata", trigger }),
        },
        {
          id: "action-5", label: readOnly ? t("切换为编辑模式") : t("切换为只读模式"),
          icon: readOnly ? <Pencil size={15} /> : <Eye size={15} />,
          onSelect: toggleReadOnly,
        },
        ...(!readOnly
          ? [
              ...(canUndoBlockDeletion ? [{
                id: "undo-block-deletion", label: t("撤销删除内容块"),
                icon: <Undo2 size={15} />, onSelect: undoBlockDeletion,
              }] : []),
              {
                id: "action-6", label: t("批量选择内容块"),
                icon: <ListChecks size={15} />,
                onSelect: blockDrag.toggleSelection,
              },
              ...(blockDrag.selecting || blockDrag.selectedIds.length
                ? [
                    {
                      id: "action-7", label: t("取消内容块选择"),
                      icon: <X size={15} />,
                      onSelect: blockDrag.clearSelection,
                    },
                  ]
                : []),
            ]
          : []),
        ...(isFoundation
          ? [
              {
                id: "action-8", label: t("平分并铺满条件与结论"),
                icon: <Rows2 size={15} />,
                onSelect: () => {
                  setDrawersExiting(false);
                  fillEqually();
                },
              },
              ...(middleCollapsed
                ? [
                    {
                      id: "action-9", label: t("显示推导过程"),
                      icon: <UnfoldVertical size={15} />,
                      onSelect: revealDerivation,
                    },
                  ]
                : []),
              {
                id: "action-10", label: drawersActive ? t("返回完整正文") : t("展开条件与结论"),
                icon: <Rows3 size={15} />,
                onSelect: toggleDrawers,
              },
            ]
          : []),
        ...(!standalonePage
          ? [
              {
                id: "action-11", label: fullPage ? t("退出全页面显示") : t("全页面显示科研笔记"),
                icon: <Maximize2 size={15} />,
                onSelect: () => setFullPage((current) => !current),
              },
              {
                id: "action-12", label: t("在新页面打开科研笔记"),
                icon: <ExternalLink size={15} />,
                onSelect: openInNewPage,
              },
            ]
          : []),
        ...(!standalonePage ? [{
          id: "action-13", label: t("关闭笔记"), icon: <X size={15} />,
          onSelect: () => onChange({ ...state, open: false }),
        }] : []),
      ]
    : [];
  const organizationTrigger = () =>
    noteHeader?.querySelector<HTMLButtonElement>(
      compactHeader
        ? ".research-note-more-toggle"
        : menuPanel?.panel === "tags"
          ? ".research-note-manage-tags"
          : ".research-note-info",
    ) ?? menuPanel!.trigger;
  const windowActions = (
    <div className="research-notebook-actions">
      {(!showingNotes || !primaryPane || emptyLibrary) && saveButton}
      {showingNotes && (
        <ResearchNoteMoreMenu
          key={note.id}
          empty={emptyLibrary}
          readOnly={readOnly}
          mapOpen={state.theoryMaps?.noteViewOpen === true}
          deleteDisabled={state.notes.length <= 1 || noteReferenced}
          deleteTitle={
            noteReferenced
              ? t("其他笔记仍引用这里的理论或公式，请先解除来源关联")
              : t("删除笔记")
          }
          onToggleMap={() => {
            const map = getResearchTheoryMap(state);
            onChange(patchTheoryMapView(state, { open: !map.open }));
          }}
          onImport={() => importRef.current?.click()}
          exporting={noteExport.busy}
          onExport={() => void noteExport.run("md")}
          onCopyLink={() => copyNoteDestination({ libraryId: workspace.profile.id, noteId: note.id })}
          onExportMedia={() => void noteExport.run("zip")}
          onDelete={deleteNote}
          extraActions={[...integration.catalog.filter(plugin => integration.plugins[plugin.id] === 'enabled').flatMap(plugin => (plugin.exporters ?? []).map(exporter => ({
            id: `export:${plugin.id}:${exporter.id}`, label: t(exporter.label), icon: <ExternalLink size={15} />,
            onSelect: () => { setPublicationError(''); openPublicationTab(() => {
              const pages: Record<string, number> = {};
              for (const reader of pageRef.current?.querySelectorAll<HTMLElement>('.research-pdf-reader[data-page]') ?? []) {
                const blockId = reader.closest<HTMLElement>('[data-block-id]')?.dataset.blockId;
                if (blockId) pages[blockId] = Number(reader.dataset.page);
              }
              return { plugin, exporter, snapshot: withPublicationPdfPages(latestState.current, note.id, pages), noteId: note.id, selectedTabs: { ...exampleTabs } };
            }, workspace.profile.id, library.directory, setPublicationError); },
          }))), ...integration.catalog.filter(plugin => integration.plugins[plugin.id] === 'enabled').flatMap(plugin => (plugin.exporters ?? []).map(exporter => ({ id: `image-create:${plugin.id}:${exporter.id}`, label: t('图片创作'), icon: <ExternalLink size={15} />, onSelect: () => openImageCreation(plugin, exporter, workspace.profile.id, library.directory, setPublicationError, t('图片创作')) }))), ...compactActions, { id: "app-settings", label: t("应用设置"), icon: <Settings2 size={15} />, onSelect: () => openSettings("general") }]}
          onCloseReading={
            primaryPane && !state.theoryMaps?.noteViewOpen && !emptyLibrary
              ? () => closeReading("primary")
              : undefined
          }
        />
      )}
      {!compactHeader && !standalonePage && (
        <div className="research-notebook-window-controls">
              <button
                data-ui="icon-action"
                className="research-notebook-action"
                aria-label={fullPage ? t("退出全页面显示") : t("全页面显示科研笔记")}
                title={fullPage ? t("退出全页面显示") : t("全页面显示")}
                aria-pressed={fullPage}
                onClick={() => setFullPage((current) => !current)}
              >
                {fullPage ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
              <button
                data-ui="icon-action"
                className="research-notebook-action"
                aria-label={t("在新页面打开科研笔记")}
                title={t("在新页面打开")}
                onClick={openInNewPage}
              >
                <ExternalLink size={15} />
              </button>
          <button
            data-ui="icon-action"
            className="research-notebook-close"
            aria-label={t("关闭笔记")}
            title={t("关闭")}
            onClick={() => onChange({ ...state, open: false })}
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );

  const openWorkspacePage = (page: ResearchWorkspacePage) => {
    setActiveImagePageId(page.kind === 'image' ? page.id : null);
    switch (page.kind) {
      case 'note':
      case 'note-map':
      case 'formula':
        setReading(page.kind === 'note-map'
          ? selectReadingPrimary(synchronizedReading, page.id)
          : activatePrimaryReadingTab(synchronizedReading, workspaceSession, workspacePageKey(page)));
        if (showingNotes && activeReadingPane?.id === 'primary') revealPaneInRail(readingRail.current, 'primary');
        else revealReadingPane.current = 'primary';
        if (page.kind === 'note-map') {
          setContentTarget(null);
          onChange(patchTheoryMapView(openLibraryNote(latestState.current, page.id, false), { open: true }));
        } else {
          openContent({ noteId: page.id, ...(page.kind === 'formula' ? { blockId: page.blockId } : {}) }, undefined, true);
        }
        break;
      case 'symbol':
        onChange({ ...latestState.current, view: 'dictionary', activeSymbolId: page.id, activeTermId: undefined });
        break;
      case 'term':
        onChange({ ...latestState.current, view: 'dictionary', activeSymbolId: '', activeTermId: page.id });
        break;
      case 'map':
        onChange({ ...latestState.current, view: 'maps', theoryMaps: { ...latestState.current.theoryMaps!, activeMapId: page.id } });
        break;
      case 'image':
        break;
    }
  };
  const openImageWorkspacePage = (image: ResearchLibraryImage) => {
    const page: ResearchWorkspacePage = { kind: 'image', id: image.assetId };
    const key = workspacePageKey(page);
    setOpenedWorkspacePages(pages => pages.some(item => workspacePageKey(item) === key) ? pages : [...pages, page]);
    setActiveImagePageId(image.assetId);
    if (leftPeek || rightPeek) closeEdgePanel(true);
    else if (!mobile && (outlineToggleRef.current?.closest('.research-notebook-layout')?.clientWidth ?? window.innerWidth) < 1000) closeOutline();
  };
  const findReadingTab = useCallback((id: string) => synchronizedReading.panes
    .filter(pane => pane.id !== 'primary')
    .flatMap(pane => readingTabs(pane).map(tab => ({ pane, tab })))
    .find(item => item.tab.id === id), [synchronizedReading.panes]);
  const selectWorkspaceTab = (id: string) => {
    if (leftPeek || rightPeek) closeEdgePanel(true);
    else if (!mobile && (outlineToggleRef.current?.closest('.research-notebook-layout')?.clientWidth ?? window.innerWidth) < 1000) closeOutline();
    const match = findReadingTab(id);
    if (match) {
      const { pane, tab } = match;
      const current = pane.tabId ?? pane.id;
      if (synchronizedReading.activeId === pane.id && current === id) revealPaneInRail(readingRail.current, pane.id);
      else revealReadingPane.current = pane.id;
      setReading(currentReading => ({
        ...setPaneTabs(currentReading, pane.id, readingTabs(pane), id),
        activeId: pane.id,
      }));
      setReadingTarget(tab.blockId ? { paneId: pane.id, target: { blockId: tab.blockId, atom: tab.atom } } : null);
      return;
    }
    const page = [...openedWorkspacePages, ...(activeWorkspacePage ? [activeWorkspacePage] : [])]
      .find(item => workspacePageKey(item) === id);
    if (page) openWorkspacePage(page);
  };

  const closeWorkspaceTab = (id: string) => {
    const match = findReadingTab(id);
    if (match) {
      const { pane } = match;
      const tabs = readingTabs(pane);
      const selected = pane.tabId ?? pane.id;
      const remaining = tabs.filter(tab => tab.id !== id);
      setWorkspaceSession(current => closeWorkspaceSessionTab(current, id));
      if (remaining.length) {
        const ordered = workspaceSession.order.filter(key => remaining.some(tab => tab.id === key));
        const fallback = id === selected ? adjacentTab(ordered.length ? ordered : remaining.map(tab => tab.id), id) : selected;
        const next = setPaneTabs(synchronizedReading, pane.id, remaining, fallback);
        setReading({ ...next, activeId: synchronizedReading.activeId === pane.id ? pane.id : synchronizedReading.activeId });
        if (id === selected && synchronizedReading.activeId === pane.id) {
          revealReadingPane.current = pane.id;
          const tab = remaining.find(item => item.id === fallback);
          setReadingTarget(tab?.blockId ? { paneId: pane.id, target: { blockId: tab.blockId, atom: tab.atom } } : null);
        }
      } else {
        closeReading(pane.id);
        if (readingTarget?.paneId === pane.id) setReadingTarget(null);
      }
      return;
    }

    const groupIds = primaryTabs.map(tab => tab.id);
    const active = id === primaryWorkspaceTabId;
    const fallback = adjacentTab(groupIds, id);
    const nextSession = closeWorkspaceSessionTab(workspaceSession, id);
    setWorkspaceSession(() => nextSession);
    if (id === currentFormulaKey) setContentTarget(null);
    if (!active) return;
    if (fallback) {
      selectWorkspaceTab(fallback);
      return;
    }
    if (extraPanes.length) {
      const next = closeReadingPane(synchronizedReading, 'primary');
      const promoted = next.panes.find(pane => pane.id === 'primary');
      setReading(next);
      if (promoted) {
        setWorkspaceSession(() => importReadingTabs(nextSession, state, readingTabs(promoted)));
        const selected = readingTabs(promoted)[0];
        openContent({ noteId: selected.noteId, ...(selected.blockId ? { blockId: selected.blockId } : {}) }, undefined, true, selected.atom);
      }
      return;
    }
    closeReading('primary');
  };

  const canSplitWorkspaceTab = (id: string) => {
    if (!showingNotes || !primaryPane || activeImagePage) return false;
    if (findReadingTab(id)) return true;
    const page = [...openedWorkspacePages, ...(activeWorkspacePage ? [activeWorkspacePage] : [])]
      .find(item => workspacePageKey(item) === id);
    return page?.kind === 'note' || page?.kind === 'formula';
  };
  const splitWorkspaceTab = (id: string, side: 'left' | 'right') => {
    const existing = findReadingTab(id);
    const pane = existing?.pane;
    if (pane) {
      const tabs = readingTabs(pane);
      if (tabs.length > 1) {
        const tab = existing!.tab;
        const paneId = crypto.randomUUID();
        revealReadingPane.current = paneId;
        setReading(current => {
          const remaining = setPaneTabs(current, pane.id, readingTabs(current.panes.find(item => item.id === pane.id)!).filter(item => item.id !== id),
            (pane.tabId ?? pane.id) === id
              ? adjacentTab(workspaceSession.order.filter(key => tabs.some(tab => tab.id === key)), id)
              : pane.tabId ?? pane.id);
          const split = splitReadingPane(remaining, { id: paneId, noteId: tab.noteId, ...(tab.blockId ? { blockId: tab.blockId } : {}) }, side);
          return setPaneTabs(split, paneId, [tab], tab.id);
        });
        return;
      }
      revealReadingPane.current = pane.id;
      setReading(current => splitReadingPane(current, pane, side));
      return;
    }
    const page = [...openedWorkspacePages, ...(activeWorkspacePage ? [activeWorkspacePage] : [])]
      .find(item => workspacePageKey(item) === id);
    if (page?.kind === 'note' || page?.kind === 'formula') {
      const paneId = crypto.randomUUID();
      revealReadingPane.current = paneId;
      const tab = { id, noteId: page.id, ...(page.kind === 'formula' ? { blockId: page.blockId } : {}) };
      const activePrimaryId = currentFormulaKey ?? currentPageKey;
      const fallbackId = activePrimaryId === id ? adjacentTab(workspaceSession.order.filter(key => {
        const candidate = workspaceSession.pages.find(item => workspacePageKey(item) === key);
        return !extraPanes.some(extra => readingTabs(extra).some(item => item.id === key))
          && (candidate?.kind === 'note' || candidate?.kind === 'formula');
      }), id) : activePrimaryId;
      const fallbackPage = workspaceSession.pages.find(item => workspacePageKey(item) === fallbackId);
      setReading(current => {
        let next = splitReadingPane(current, {
          id: paneId, noteId: page.id, ...(page.kind === 'formula' ? { blockId: page.blockId } : {}),
        }, side);
        next = setPaneTabs(next, paneId, [tab], id);
        if (fallbackPage?.kind === 'note' || fallbackPage?.kind === 'formula') {
          const primaryTabs = workspaceSession.order.flatMap(key => {
            const candidate = workspaceSession.pages.find(item => workspacePageKey(item) === key);
            if (!candidate || candidate.kind !== 'note' && candidate.kind !== 'formula') return [];
            if (key === id || extraPanes.some(extra => readingTabs(extra).some(item => item.id === key))) return [];
            return [{ id: key, noteId: candidate.id, ...(candidate.kind === 'formula' ? { blockId: candidate.blockId } : {}) }];
          });
          next = setPaneTabs(next, 'primary', primaryTabs, fallbackId);
          next = { ...next, primaryNoteId: fallbackPage.id };
        }
        return next;
      });
      if (fallbackPage?.kind === 'note' || fallbackPage?.kind === 'formula')
        openContent({ noteId: fallbackPage.id, ...(fallbackPage.kind === 'formula' ? { blockId: fallbackPage.blockId } : {}) }, undefined, true);
    }
  };
  const restoreWorkspacePage = useEffectEvent((page: ResearchWorkspacePage) => openWorkspacePage(page));
  const restoreWorkspacePane = useEffectEvent((id: string) => selectWorkspaceTab(id));
  const workspaceTabState = workspaceTabList(
    workspaceSession,
    state,
    synchronizedReading.panes,
    activeWorkspacePage,
  );
  const paneForTab = new Map(extraPanes.flatMap(pane => readingTabs(pane).map(tab => [tab.id, pane] as const)));
  const splitTabs = new Map(workspaceTabState.tabs.filter(tab => paneForTab.has(tab.id)).map(tab => [tab.id, tab]));
  const primaryTabs = workspaceTabState.tabs.filter(tab => !splitTabs.has(tab.id));
  const readingPanes = primaryPane
    ? readingPanesInView(synchronizedReading)
    : [{ id: 'primary', noteId: note.id, parentId: null }];
  const hasReadingTabStrips = showingNotes && !activeImagePage && !emptyLibrary;
  const workspaceTabGroups = hasReadingTabStrips
    ? readingPanes.map(pane => {
      const tabs = workspaceTabState.tabs.filter(tab => pane.id === 'primary'
        ? !paneForTab.has(tab.id)
        : paneForTab.get(tab.id)?.id === pane.id);
      return { id: pane.id, tabs };
    })
    : [{ id: 'primary', tabs: workspaceTabState.tabs }];
  const workspaceTabs = workspaceTabGroups.flatMap(group => group.tabs);
  if (workspaceTabState.next !== workspaceSession) setWorkspaceSession(() => workspaceTabState.next);
  const primaryWorkspaceTabId = activeImagePageKey ?? currentFormulaKey ?? currentPageKey;
  const activeWorkspaceTabId = hasReadingTabStrips && activeReadingPane?.id !== 'primary' && activeReadingPane?.id
    ? activeReadingPane.tabId ?? activeReadingPane.id : primaryWorkspaceTabId;
  const moveWorkspaceTabToPane = (id: string, targetPaneId: string, insert?: { target: string; after: boolean }) => {
    if (targetPaneId === 'primary') {
      const page = workspaceSession.pages.find(item => workspacePageKey(item) === id);
      const readingTab = findReadingTab(id)?.tab;
      if ((!page || (page.kind !== 'note' && page.kind !== 'formula'))
        && (!readingTab || !state.notes.some(note => note.id === readingTab.noteId))) return;
    } else if (!extraPanes.some(pane => pane.id === targetPaneId)) return;
    const result = transferReadingTab(synchronizedReading, workspaceSession, state, {
      from: workspaceTabGroups.find(group => group.tabs.some(tab => tab.id === id))?.id ?? 'primary',
      to: targetPaneId, id, primaryId: primaryWorkspaceTabId, insert,
    });
    if (!result) return;
    setWorkspaceSession(() => result.session);
    setReading(result.reading);
    setReadingTarget(null);
    revealReadingPane.current = result.destination;
    if (result.destination === 'primary' && result.open) {
      openContent({ noteId: result.open.noteId, ...(result.open.blockId ? { blockId: result.open.blockId } : {}) }, undefined, true, result.open.atom);
    } else {
      requestAnimationFrame(() => {
        const pane = readingRail.current?.querySelector<HTMLElement>(`[data-workspace-pane="${CSS.escape(result.destination)}"]`);
        pane?.querySelector<HTMLButtonElement>(`.research-workspace-tab-strip [data-tab-id="${CSS.escape(result.tabId)}"] [role="tab"]`)?.focus({ preventScroll: true });
      });
    }
  };
  const workspaceTabStrip = (index: number) => {
    const group = workspaceTabGroups[index];
    if (!group?.tabs.length) return null;
    return <ResearchWorkspaceTabStrip
      tabs={group.tabs}
      activeId={group.id === 'primary' ? primaryWorkspaceTabId : (synchronizedReading.panes.find(pane => pane.id === group.id)?.tabId ?? group.id)}
      paneNumber={workspaceTabGroups.length > 1 ? index + 1 : undefined}
      paneActive={workspaceTabGroups.length === 1 || group.id === activeReadingPane?.id}
      moveTargets={workspaceTabGroups.flatMap(({ id }, i) => i !== index ? [{ id, number: i + 1 }] : [])}
      onTransfer={moveWorkspaceTabToPane}
      onSelect={selectWorkspaceTab}
      onClose={closeWorkspaceTab}
      onPin={id => setWorkspaceSession(current => toggleWorkspacePin(current, id))}
      onMove={(id, target, after) => setWorkspaceSession(current => moveWorkspaceTab(current, id, target, after))}
      onSplit={splitWorkspaceTab}
      canSplit={canSplitWorkspaceTab}
    />;
  };

  const wrapReadingPane = (id: string, index: number, content: ReactNode) => (
    <div key={id} className="research-workspace-pane" data-workspace-pane={id}>
      {hasReadingTabStrips && workspaceTabStrip(index)}
      {content}
    </div>
  );
  useWorkspaceScroll({
    scope: library.status === 'loading' ? null : workspaceSessionScope,
    shell: notebookShell,
    pageKey: activeImagePageKey ?? currentFormulaKey ?? currentPageKey,
    sidebarPageKey: JSON.stringify([sidebarView, sidebarNoteLibrary, manualOpen, ...(showingNoteSidebar && noteBrowse.folders ? ['folders'] : [])]),
    panes: synchronizedReading.panes,
    primaryTarget: contentTarget && contentTarget.noteId === note.id ? contentTarget : false,
    readingTarget,
    visible: state.open && !settingsSection,
  });

  useEffect(() => {
    if (library.status === 'loading' || workspaceSessionState.scope !== workspaceSessionScope) return;
    if (pendingWorkspaceRestore.current && pendingWorkspaceRestore.current.scope !== workspaceSessionScope)
      pendingWorkspaceRestore.current = null;
    const pending = pendingWorkspaceRestore.current;
    if (pending?.scope === workspaceSessionScope) {
      if (activeWorkspaceTabId === pending.id) {
        pendingWorkspaceRestore.current = null;
        restoredWorkspaceScope.current = workspaceSessionScope;
      }
      return;
    }
    if (restoredWorkspaceScope.current === workspaceSessionScope) return;
    const id = workspaceSession.active;
    if (!id || activeWorkspaceTabId === id) {
      restoredWorkspaceScope.current = workspaceSessionScope;
      return;
    }
    const page = [...workspaceSession.pages, ...(activeWorkspacePage ? [activeWorkspacePage] : [])]
      .find(item => workspacePageKey(item) === id && workspacePageTitle(state, item) !== undefined);
    if (page) {
      pendingWorkspaceRestore.current = { scope: workspaceSessionScope, id };
      window.setTimeout(() => {
        if (notebookShell.current && pendingWorkspaceRestore.current?.scope === workspaceSessionScope)
          restoreWorkspacePage(page);
      }, 0);
      return;
    }
    const tab = findReadingTab(id);
    if (tab) {
      pendingWorkspaceRestore.current = { scope: workspaceSessionScope, id };
      window.setTimeout(() => {
        if (notebookShell.current && pendingWorkspaceRestore.current?.scope === workspaceSessionScope)
          restoreWorkspacePane(id);
      }, 0);
      return;
    }
    restoredWorkspaceScope.current = workspaceSessionScope;
  }, [activeWorkspacePage, activeWorkspaceTabId, extraPanes, findReadingTab, library.status, state, workspaceSession, workspaceSessionScope, workspaceSessionState.scope]);

  useEffect(() => {
    if (workspaceSessionState.scope !== workspaceSessionScope || restoredWorkspaceScope.current !== workspaceSessionScope || pendingWorkspaceRestore.current) return;
    saveWorkspaceSession(workspaceSessionScope, workspaceSession, activeWorkspaceTabId);
  }, [activeWorkspaceTabId, workspaceSession, workspaceSessionScope, workspaceSessionState.scope]);

  const navigateWorkspaceTab = useEffectEvent((direction: -1 | 1) => {
    if (!workspaceTabs.length) return;
    const activeIndex = workspaceTabs.findIndex(tab => tab.id === activeWorkspaceTabId);
    const next = (activeIndex + direction + workspaceTabs.length) % workspaceTabs.length;
    selectWorkspaceTab(workspaceTabs[next].id);
  });
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !state.open || settingsSection || !workspaceTabs.length) return;
      const alternate = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.key === '[' || event.key === ']');
      const control = (event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'Tab' || event.key === 'PageUp' || event.key === 'PageDown');
      if (!alternate && !control) return;
      event.preventDefault();
      const backwards = event.key === '[' || event.key === 'PageUp' || (event.key === 'Tab' && event.shiftKey);
      navigateWorkspaceTab(backwards ? -1 : 1);
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [settingsSection, state.open, workspaceTabs.length]);

  const selectedRightTab: RightSidebarView = aiDockSelected ? 'ai' : workspaceTabsSelected ? 'tabs' : recipeActive ? 'recipe' : symbolBacklinksAvailable ? 'backlinks' : rightContentTab;
  const rightTabs: ResearchSidebarTab<RightSidebarView>[] = [
    ...(outlineContentAvailable ? [
      ...(!symbolBacklinksAvailable ? [{ id: 'outline' as const, label: t('大纲'), icon: <ListTree size={18} aria-hidden="true" /> }] : []),
      { id: 'backlinks' as const, label: t('反向链接'), icon: <Link2 size={18} aria-hidden="true" /> },
      { id: 'recipe' as const, label: t('变量配方'), icon: <FlaskConical size={18} aria-hidden="true" /> },
    ].map(tab => ({ ...tab, controls: 'research-note-outline' })) : []),
    { id: 'tabs', label: t('标签页管理'), icon: <ListCollapse size={18} aria-hidden="true" />, elementId: 'research-workspace-tabs-tab', controls: 'research-workspace-tabs-panel' },
    ...(aiDocked ? [{ id: 'ai' as const, label: t('智能助理'), icon: <Sparkles size={18} aria-hidden="true" />, controls: 'mewiki-ai-floating-panel' }] : []),
  ];
  const rightSidebarTabs = rightTabs.map(tab => {
    if (tab.id === 'ai') return { ...tab, elementId: 'mewiki-ai-sidebar-tab', controls: 'mewiki-ai-floating-content' };
    if (tab.id === 'recipe' || (tab.id === 'backlinks' && symbolBacklinksAvailable)) {
      const panel = `research-${symbolBacklinksAvailable ? 'symbol' : 'note'}-${tab.id}`;
      return { ...tab, elementId: `${panel}-tab`, controls: `${panel}-panel` };
    }
    return tab;
  });
  const selectRightTab = (view: RightSidebarView) => {
    if (view === 'ai') {
      setAiDockActive(true);
      if (!rightRibbon) setAiActivation({ id: crypto.randomUUID() });
    } else {
      selectRecipePanel(view === 'recipe');
      if (view === 'tabs') setWorkspaceTabsActive(true);
      else if (view !== 'recipe') setRightContentTab(view);
    }
  };
  const selectRightRibbon = (view: RightSidebarView, trigger: HTMLButtonElement) => {
    edgeTrigger.current = trigger;
    setEdgePanel(rightPeek && selectedRightTab === view ? null : { side: 'right', scope: edgeScope });
    selectRightTab(view);
  };
  const rightHeaderTabs = <ResearchSidebarTabs className="research-outline-tabs" label={symbolBacklinksAvailable && !aiDockSelected ? t('符号右侧面板') : t('笔记右侧面板')}
    focusGroup="right" selected={selectedRightTab} tabs={rightSidebarTabs} onSelect={selectRightTab} />;
  const aiPanel = aiPanelVisibility !== 'unopened' && !requiredBodies.length ? <AiFloatingPanel key={`ai-floating:${workspace.profile.id}`} libraryId={workspace.profile.id} activation={aiActivation}
    onEscape={rightPeek ? () => closeEdgePanel(true) : undefined}
    docked={aiDocked} ribbonOnly={rightRibbon} tabs={aiDockSelected ? rightHeaderTabs : undefined} panelControls={rightPinned && aiDockSelected ? rightPanelControl : undefined} onDockToggle={toggleAiDock} suspended={!aiOpen || !!settingsSection || !!pendingDeleteNote || (aiDocked ? !outlineVisible || !aiDockSelected : mobileSidebarOpen)}><AiWorkspace readOnly={readOnly} reviewHost={aiReviewHost}
    panelHidden={!aiOpen} settingsOpen={!!settingsSection} onTaskStatusChange={setAiTaskStatus}
    selectionRequest={aiSelectionRequest}
    onSelectionConsumed={id => setAiSelectionRequest(current => current?.id === id ? undefined : current)}
    onOpenNote={(id, blockId, source, atom) => {
      if (mobile) closeEdgePanel();
      if (state.view === 'notes' || state.view === 'foundations') openLinkedNote('primary', id, blockId, source, atom);
      else openContent({ noteId: id, ...(blockId ? { blockId } : {}) }, undefined, false, atom);
    }}
    onOpenReference={reference => {
      if (mobile) closeEdgePanel();
      if (reference.kind === 'note') { openContent({ noteId: reference.id }); return; }
      if (reference.kind === 'module') {
        if (reference.id === 'library') { openSettings('storage'); return; }
        if (reference.id === 'manual') { openManual(); return; }
        if (['symbols', 'terms', 'foundations', 'notes', 'maps'].includes(reference.id)) {
          revealSidebar('left'); browseSidebar(reference.id as MainSidebarView);
        }
        return;
      }
      if (reference.kind === 'symbol' || reference.kind === 'term') {
        const isTerm = reference.kind === 'term';
        browseSidebar(isTerm ? 'terms' : 'symbols');
        onChange({ ...state, view: 'dictionary', activeSymbolId: isTerm ? '' : reference.id, activeTermId: isTerm ? reference.id : undefined });
      } else if (reference.kind === 'map' && state.theoryMaps?.documents.some(map => map.id === reference.id)) {
        browseSidebar('maps');
        onChange({ ...state, view: 'maps', theoryMaps: { ...state.theoryMaps, activeMapId: reference.id } });
      }
    }}
    onClose={hideAiPanel} onSettings={() => openSettings('ai')} /></AiFloatingPanel> : null;

  return (
    <DeviceInspectorModal
      open={state.open}
      title={t('觅维')}
      hideHeader
      focusContentOnOpen={standalonePage}
      className={isFullPage ? "research-notebook-fullpage" : ""}
      onClose={() =>
        standalonePage ? undefined : onChange({ ...state, open: false })
      }
      testId="research-notebook"
    >
      <ResearchPdfWindowProvider key={workspace.profile.id}>
      <ResearchVariableRecipeContext.Provider value={inspectRecipe}>
        <div ref={notebookShell} className="research-notebook-shell" hidden={settingsSection !== null}>
          <IntegrationNotice />
          {noteExport.feedback}
          {publicationError && <p className="research-notebook-import-error" role="alert">{localizeError(publicationError)}</p>}
          <input
            ref={importRef}
            hidden
            type="file"
            accept=".md,text/markdown,text/plain"
            aria-label={t("导入 Markdown 文件")}
            onChange={(event) => void importNote(event)}
          />
          {menuPanel?.noteId === note.id && (
            <ResearchNoteOrganizationPanel
              state={state}
              note={note}
              readOnly={readOnly}
              onChange={onChange}
              panel={menuPanel.panel}
              trigger={menuPanel.trigger}
              getTrigger={organizationTrigger}
              onOpenNote={(id) => openContent({ noteId: id })}
              onClose={(restoreFocus) => {
                if (restoreFocus)
                  organizationTrigger().focus({ preventScroll: true });
                setMenuPanel(null);
              }}
            />
          )}
          {library.status === "loading" || requiredBodies.length ? (
            <div className="research-library-loading" role="status">
              {library.loadError ? <><span role="alert">{localizeError(library.loadError)}</span>
                <button type="button" onClick={() => void controller.synchronize().then(() => controller.loadNotes(requiredBodies)).catch(() => {})}>{t("重试")}</button></> : t("正在读取本地资料库…")}</div>
          ) : (
            <ResearchTagTreeToolbarContext.Provider value={{ target: categoryToolbar, setTarget: setCategoryToolbar }}>
              <div
                className={`research-notebook-layout${leftRibbon ? " is-sidebar-collapsed" : ""}${mobile ? " is-mobile" : rightRibbon ? " has-right-ribbon" : " has-outline"}${!hasReadingTabStrips && primaryTabs.length ? " has-workspace-tab-row" : ""}`}
                data-left-peek={leftPeek || undefined}
                data-right-peek={rightPeek || undefined}
                onClick={event => {
                  if (!leftPeek || !(event.target instanceof Element)) return;
                  if (event.target.closest('.research-notebook-sidebar [data-research-choice], .research-dictionary-sidebar [data-research-choice], .theory-document-list-item')) closeEdgePanel();
                }}
              >
                {mobile && <>
                  <button className="research-mobile-toggle research-mobile-left-toggle" type="button"
                    aria-label={leftPeek ? t("收起笔记左侧面板") : t("展开笔记左侧面板")}
                    aria-expanded={leftPeek} aria-controls="research-sidebar-navigation"
                    onClick={() => leftPeek ? closeEdgePanel(true) : revealSidebar('left')}>
                    <PanelLeft size={20} aria-hidden="true" />
                  </button>
                  <button className="research-mobile-toggle research-mobile-right-toggle" type="button"
                    aria-label={rightPeek ? t`收起${rightPanelLabel}` : t`展开${rightPanelLabel}`}
                    aria-expanded={rightPeek} aria-controls={rightTabs.find(tab => tab.id === selectedRightTab)?.controls}
                    onClick={() => rightPeek ? closeEdgePanel(true) : revealSidebar('right')}>
                    <PanelRight size={20} aria-hidden="true" />
                  </button>
                  {(leftPeek || rightPeek) && <div className="research-mobile-backdrop" aria-hidden="true" />}
                </>}
                {!hasReadingTabStrips && workspaceTabStrip(0)}
                <div id="research-sidebar-navigation" className="research-sidebar-navigation">
                  <ResearchSidebarTabs className={`research-notebook-mode-tabs${leftRibbon ? ' research-sidebar-ribbon' : ''}`}
                    label={t('科研笔记视图')} vertical={leftRibbon} selected={sidebarView} expanded={leftPeek ? sidebarView : undefined}
                    tabs={visibleSidebarModes.map(({ view, label, Icon }) => ({ id: view, label: t(label), icon: <Icon size={18} aria-hidden="true" />,
                      controls: view === 'symbols' ? 'research-dictionary-sidebar' : view === 'terms' ? 'research-term-dictionary-sidebar' : view === 'images' ? 'research-image-library-sidebar' : view === 'literature' ? 'research-literature-sidebar' : view === 'maps' ? 'research-theory-sidebar' : view === 'manual' ? 'research-manual-sidebar' : 'research-notebook-sidebar' }))}
                    onSelect={(view, trigger) => {
                      if (leftRibbon) {
                        edgeTrigger.current = trigger;
                        setEdgePanel(leftPeek && sidebarView === view ? null : { side: 'left', scope: edgeScope });
                      }
                      browseSidebar(view);
                    }} />
                  <div
                    className="research-sidebar-footer"
                    role="toolbar"
                    aria-orientation={leftRibbon ? "vertical" : "horizontal"}
                    aria-label={t("页面设置")}
                  >
                    <div className="research-sidebar-account-slot">
                      <button
                        type="button"
                        data-ui="icon-action"
                        className="research-sidebar-account"
                        aria-label={t("用户账户")}
                        title={t("登录功能即将推出")}
                        disabled
                      >
                        <CircleUserRound size={16} aria-hidden="true" />
                      </button>
                    </div>
                    <ResearchFooterQuickSettings scope={JSON.stringify([edgeScope, leftPeek])} disabled={settingsBusy || !!pendingDeleteNote} />
                    <button
                      type="button"
                      data-ui="icon-action"
                      className="research-notebook-settings"
                      aria-label={t("应用设置")}
                      title={
                        library.error || library.cacheError || t("应用设置")
                      }
                      data-testid="research-library-save-status"
                      data-save-status={library.status}
                      onClick={() => openSettings(library.error || library.cacheError ? "storage" : "general")}
                    >
                      <Settings2 size={16} aria-hidden="true" />
                      {(library.status === "error" ||
                        library.status === "conflict" ||
                        library.cacheError) && (
                        <span className="research-settings-warning" role="status" aria-label={t("保存异常")} />
                      )}
                    </button>
                    <button type="button" data-ui="icon-action" className="research-sidebar-manual" aria-label={t('使用手册')}
                      title={manualOpen ? t('关闭使用手册') : t('打开使用手册')} aria-pressed={manualOpen}
                      onClick={() => { closeEdgePanel(); toggleManual(); }}><BookOpen size={16} aria-hidden="true" /></button>
                    {!mobile && leftPanelControl}
                  </div>
                </div>
                {rightRibbon && <ResearchSidebarTabs className="research-sidebar-ribbon is-right"
                  label={t('笔记右侧面板')} vertical focusGroup="right" selected={selectedRightTab} expanded={rightPeek ? selectedRightTab : undefined}
                  trailing={rightPanelControl} tabs={rightSidebarTabs} onSelect={selectRightRibbon} />}
                {!mobile && <ResearchSidebarResize />}
                {sidebarView === "manual" && <ResearchManualSidebar state={manualSidebarState} query={manualQuery} onQuery={setManualQuery}
                  onClose={closeManual} onOpenNote={id => applyNavigationChange(patchTheoryMapView(openLibraryNote(manualSidebarState, id, false), { open: false }))} />}
                {sidebarView === "images" && <ResearchImageLibrary onOpenImage={openImageWorkspacePage} />}
                {sidebarView === "literature" && <ResearchLiterature key={`literature:${workspace.profile.id}`} />}
                <ResearchDictionary
                  active={state.view === "dictionary"}
                  sidebarKind={sidebarView === "symbols" ? "symbol" : sidebarView === "terms" ? "term" : null}
                  onOpenKind={kind => {
                    if (mobile) closeEdgePanel();
                    setSidebarNavigation({
                      contentKey: JSON.stringify(["dictionary", [state.activeSymbolId, state.activeTermId]]),
                      view: kind === "term" ? "terms" : "symbols",
                    });
                  }}
                  state={state}
                  onChange={onChange}
                  windowActions={windowActions}
                />
                <ResearchTheoryDocuments
                  key={workspace.profile.id}
                  active={state.view === "maps"}
                  sidebarActive={sidebarView === "maps"}
                  state={state}
                  onChange={onChange}
                  readOnly={readOnly}
                  onToggleReadOnly={() => setReadOnly((value) => !value)}
                  onOpenContent={openContent}
                  windowActions={windowActions}
                />
                <div
                  className={`research-notebook-view${showingNotes || showingNoteSidebar || !!activeImagePage ? " is-active" : ""}`}
                  aria-hidden={!showingNotes && !showingNoteSidebar && !activeImagePage}
                >
                  {activeImagePage && <ResearchImageWorkspacePage
                    key={activeImagePage.assetId}
                    image={activeImagePage}
                    state={state}
                    canInsert={canInsertLibraryImage}
                    onInsert={image => insertLibraryImage(note.id, image)}
                    onOpenNote={noteId => applyNavigationChange(openLibraryNote(latestState.current, noteId, false))}
                  />}
                  {showingNoteSidebar && <aside
                    id="research-notebook-sidebar"
                    className="research-notebook-sidebar"
                    aria-label={t("研究笔记列表")}
                  >
                    <ResearchNoteTree
                      key={noteBrowse.key}
                      browse={noteBrowse}
                      onCreateNote={folderId => createNote(sidebarNoteLibrary, folderId)}
                      state={state}
                      library={sidebarNoteLibrary}
                      onChange={onChange}
                      onOpenNote={id => applyNavigationChange(openLibraryNote(latestState.current, id, false))}
                    />
                    {importError && (
                      <p
                        className="research-notebook-import-error"
                        role="alert"
                      >
                        {localizeError(importError)}
                      </p>
                    )}
                  </aside>}

                  {emptyLibrary ? (
                    <section
                      className="research-notebook-editor"
                      hidden={!showingNotes || !!activeImagePage}
                      aria-label={t("研究笔记编辑器")}
                    >
                      <div className="research-notebook-toolbar">
                        <div className="research-page-tags" />
                        {noteActions}
                        {windowActions}
                      </div>
                      <div className="research-library-empty-page">
                        <BookOpen size={24} />
                        <h2>
                          {currentNoteLibrary(state) === "foundation"
                            ? t("基础理论库暂无笔记")
                            : t("研究记录库暂无笔记")}
                        </h2>
                        <p>
                          {currentNoteLibrary(state) === "foundation"
                            ? t("收录公共理论的标准结论、成立条件和文献出处。")
                            : t("记录场景应用、公式推导与实验观察。")}
                        </p>
                        <button type="button" onClick={() => createNote()}>
                          {t("新建笔记")}</button>
                      </div>
                    </section>
                  ) : (
                    <div
                      ref={readingRail}
                      hidden={!showingNotes || !!activeImagePage}
                      className={`research-reading-rail${extraPanes.length ? " has-splits" : ""}`}
                      data-fixed-note-width={noteWidth !== "full" || undefined}
                      style={{ "--research-note-display-width": noteWidth === "full" ? "none" : `${noteWidth}mm` } as CSSProperties}
                      aria-label={t("笔记分屏阅读")}
                    >
                      {readingPanes.map((pane, index) => {
                        if (pane.id === "primary") return wrapReadingPane(pane.id, index, primaryPane ? (
                        <ResearchNoteLinkContext.Provider value={primaryLinkContext}>
                          <WordCountScope noteId={note.id}>
                          <section
                            ref={saveFocus}
                            tabIndex={-1}
                            className={`research-notebook-editor${readOnly ? " is-readonly" : ""}`}
                            aria-label={t("研究笔记编辑器")}
                            onClickCapture={event => selectBlockActions(event.currentTarget, event.target)}
                            data-reading-pane-id="primary"
                            data-reading-note-id={note.id}
                            data-note-library={getNoteLibrary(note)}
                            data-reading-active={
                              activeReadingPane?.id === "primary"
                            }
                            onPointerDownCapture={() =>
                              activateReadingPane("primary")
                            }
                            onFocusCapture={event => {
                              selectBlockActions(event.currentTarget, event.target);
                              activateReadingPane("primary");
                            }}
                          >
                            <span className="visually-hidden" role="status">{blockClipboardStatus}</span>
                            <div
                              ref={setNoteHeader}
                              className={`research-notebook-toolbar research-note-header${compactHeader ? " is-compact" : ""}${state.theoryMaps?.noteViewOpen ? " is-map-view" : ""}`}
                              style={noteTitleLayout ? {
                                "--research-note-title-width": `${noteTitleLayout.titleWidth}px`,
                                "--research-note-leading-width": `${noteTitleLayout.leadingWidth}px`,
                              } as CSSProperties : undefined}
                              role="toolbar"
                              aria-label={t("笔记管理")}
                            >
                              <div className="research-note-header-leading">
                                {!compactHeader && (
                                  <div className="research-page-tags">
                                    <ResearchNoteOrganizationBar
                                      key={`${note.id}:${readOnly ? "read" : "edit"}`}
                                      activePanel={
                                        menuPanel?.noteId === note.id
                                          ? menuPanel.panel
                                          : undefined
                                      }
                                      onOpenPanel={(panel, trigger) =>
                                        setMenuPanel((previous) =>
                                          previous?.noteId === note.id &&
                                          previous.panel === panel
                                            ? null
                                            : {
                                                noteId: note.id,
                                                panel,
                                                trigger,
                                              },
                                        )
                                      }
                                    />
                                    <ResearchNoteTags
                                      state={state}
                                      note={note}
                                      onChange={onChange}
                                      hidden={noteTitleLayout?.hideTags}
                                    />
                                  </div>
                                )}
                              </div>
                              <ResearchNoteTitle
                                key={note.id}
                                title={note.title}
                                placeholder={
                                  currentNoteLibrary(state) === "foundation"
                                    ? t("未命名基础理论")
                                    : t("未命名笔记")
                                }
                                readOnly={readOnly}
                                onChange={(title) => setNote({ title })}
                              />
                              <div className="research-note-header-actions">
                                {!compactHeader && noteActions}
                                {windowActions}
                                {widthTrigger && !settingsSection && <ResearchNoteWidth trigger={widthTrigger} width={noteWidth}
                                  paged={paged} onLayout={setPaged}
                                  onChange={setNoteWidth} onClose={restore => {
                                    if (restore) widthTrigger.focus({ preventScroll: true });
                                    setWidthTrigger(null);
                                  }} />}
                              </div>
                            </div>

                            {state.theoryMaps?.noteViewOpen && showingNotes ? (
                              <ResearchTheoryMap
                                state={state}
                                onChange={onChange}
                                readOnly={readOnly}
                                onOpenContent={openContent}
                                toolbarContainer={noteMapTools}
                              />
                            ) : (
                              <div
                                className="research-note-page"
                                ref={pageRef}
                                data-research-dragging={
                                  blockDrag.activeIds.length > 0
                                }
                                data-research-selecting={blockDrag.selecting}
                                onPasteCapture={(event) => {
                                  const target =
                                    event.target instanceof HTMLElement
                                      ? event.target
                                      : null;
                                  if (
                                    readOnly ||
                                    target?.closest(
                                      ".research-graph-dialog, .research-formula-editor, .research-formula-composer, .research-media-block, input, textarea:not(.research-text-source)",
                                    )
                                  )
                                    return;
                                  const files = [
                                    ...event.clipboardData.files,
                                  ].filter((file) => mediaBlockFileKind(file));
                                  if (files.length) {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    void acceptNoteMedia(files, target);
                                  }
                                }}
                                onDragOver={(event) => {
                                  if (!readOnly && event.dataTransfer.types.includes(researchImageDragType)) {
                                    event.preventDefault();
                                    event.dataTransfer.dropEffect = library.busy || workspace.switching ? "none" : "copy";
                                  } else if (
                                    !readOnly &&
                                    event.dataTransfer.types.includes("Files")
                                  )
                                    event.preventDefault();
                                }}
                                onDrop={(event) => {
                                  if (!readOnly && event.dataTransfer.types.includes(researchImageDragType)) {
                                    acceptLibraryImageDrop(event, note.id);
                                  } else if (
                                    !readOnly &&
                                    event.dataTransfer.files.length
                                  ) {
                                    event.preventDefault();
                                    void acceptNoteMedia(
                                      [...event.dataTransfer.files],
                                      event.target instanceof HTMLElement
                                        ? event.target
                                        : null,
                                    );
                                  }
                                }}
                              >
                                {blockDrag.indicator && (
                                  <div
                                    className="research-block-drop-indicator"
                                    aria-hidden="true"
                                    style={{
                                      left: blockDrag.indicator.left,
                                      top: blockDrag.indicator.top,
                                      width: blockDrag.indicator.width,
                                    }}
                                  />
                                )}
                                <span
                                  className="research-block-drag-status"
                                  role="status"
                                  aria-live="polite"
                                >
                                  {blockDrag.announcement}
                                </span>
                                {!readOnly &&
                                  mediaImportStatus?.noteId === note.id &&
                                  mediaImportStatus.directory ===
                                    library.directory && (
                                    <p
                                      role="status"
                                      className="research-media-progress"
                                    >
                                      {mediaImportStatus.text}
                                    </p>
                                  )}
                                {!readOnly &&
                                  blockUndoError === blockUndoScope && (
                                    <p role="alert" className="research-media-error">
                                      {t("原位置或关联内容已变化，无法恢复这次删除。")}
                                    </p>
                                  )}
                                {!readOnly &&
                                  blockConversionError?.noteId === note.id && (
                                    <p
                                      role="alert"
                                      className="research-media-error"
                                    >
                                      {blockConversionError.text}
                                    </p>
                                  )}
                                <div
                                  ref={setFrame}
                                  className={`research-note-content-frame${isFoundation ? " has-theory-drawers" : ""}`}
                                  style={frameStyle}
                                  data-drawers-resizing={resizing !== null}
                                  data-drawers-enabled={drawersActive}
                                  data-given-open={
                                    drawersActive && drawers.given
                                  }
                                  data-conclusion-open={
                                    drawersActive && drawers.conclusion
                                  }
                                  data-derivation-hidden={derivationHidden}
                                  onTransitionEnd={(event) => {
                                    if (
                                      event.target === event.currentTarget &&
                                      event.propertyName ===
                                        "grid-template-rows" &&
                                      !drawers.enabled
                                    )
                                      setDrawersExiting(false);
                                  }}
                                >
                                  {isFoundation && (
                                    <ResearchTheoryDrawer
                                      section="given"
                                      active={drawersActive}
                                      open={drawersActive && drawers.given}
                                      resizeHandle={resizeHandle("given")}
                                      dragOver={
                                        blockDrag.indicator?.zone === "given"
                                      }
                                      onToggle={() =>
                                        setDrawers((current) => ({
                                          ...current,
                                          given: !current.given,
                                        }))
                                      }
                                    >
                                      {separateTheoryContent &&
                                        renderDrawerContent("given")}
                                    </ResearchTheoryDrawer>
                                  )}
                                  <div
                                    className="research-note-main"
                                    inert={derivationHidden}
                                    aria-hidden={derivationHidden}
                                  >
                                    <div
                                      className={`research-note-scroll${paged ? " is-paper-view" : ""}`}
                                      ref={scrollRef}
                                      data-research-drop-area={
                                        separateTheoryContent
                                          ? "derivation"
                                          : "full"
                                      }
                                      data-research-drop-active={
                                        blockDrag.indicator?.zone ===
                                        (separateTheoryContent
                                          ? "derivation"
                                          : "full")
                                      }
                                    >
                                      <ResearchNotePages
                                        key={`${note.id}:${readOnly ? "read" : "edit"}`}
                                        blocks={note.blocks} paged={paged} readOnly={readOnly} renderBlock={renderBlock}
                                        renderFlow={separateTheoryContent
                                          ? blocks => theoryReadingFlow(blocks).map(
                                              (item) => {
                                                if (item.kind === "content")
                                                  return renderBlock(
                                                    item.block,
                                                  );
                                                const first = item.blocks[0];
                                                const label =
                                                  item.section === "given"
                                                    ? t("条件")
                                                    : t("结论");
                                                const location =
                                                  item.section === "given"
                                                    ? t("上方")
                                                    : t("下方");
                                                const Direction =
                                                  item.section === "given"
                                                    ? ArrowUp
                                                    : ArrowDown;
                                                return (
                                                  <div
                                                    className="research-theory-source-marker"
                                                    data-theory-source-id={
                                                      first.id
                                                    }
                                                    key={`source:${first.id}`}
                                                  >
                                                    <button
                                                      type="button"
                                                      aria-label={t`查看${location}“${label}”面板中的${item.blocks.length}项内容`}
                                                      onClick={() =>
                                                        openContent({
                                                          noteId: note.id,
                                                          blockId: first.id,
                                                        })
                                                      }
                                                    >
                                                      <Direction
                                                        size={14}
                                                        aria-hidden="true"
                                                      />
                                                      <span>
                                                        {first.type ===
                                                          "heading" && (
                                                          <strong>
                                                            {first.text}
                                                          </strong>
                                                        )}
                                                        {item.blocks.length}{" "}
                                                        {t("项内容已在")}{location}“
                                                        {label}{t("”面板显示")}</span>
                                                    </button>
                                                  </div>
                                                );
                                              },
                                            )
                                          : undefined}
                                      >
                                        {!readOnly && (
                                          <div
                                            key={note.id}
                                            className="research-note-insert-tail"
                                          >
                                            <ResearchBlockInsert
                                              atEnd
                                              canInsertEvidence={!!citation}
                                              onInsert={(
                                                type,
                                                _position,
                                                options,
                                              ) =>
                                                addBlock(
                                                  type,
                                                  undefined,
                                                  "above",
                                                  separateTheoryContent
                                                    ? "derivation"
                                                    : undefined,
                                                  undefined,
                                                  options,
                                                )
                                              }
                                            />
                                            {note.blocks.length === 0 && (
                                              <p>
                                                {t("点击左侧 ＋，开始添加研究内容。")}</p>
                                            )}
                                          </div>
                                        )}
                                        {readOnly &&
                                          note.blocks.length === 0 && (
                                            <p className="research-empty-note">
                                              {t("这篇笔记暂无内容。")}</p>
                                          )}
                                        <ResearchBibliography numbers={citationNumbers} entries={state.literature ?? []} />
                                      </ResearchNotePages>
                                    </div>
                                  </div>
                                  {isFoundation && (
                                    <ResearchTheoryDrawer
                                      section="conclusion"
                                      active={drawersActive}
                                      open={drawersActive && drawers.conclusion}
                                      resizeHandle={resizeHandle("conclusion")}
                                      dragOver={
                                        blockDrag.indicator?.zone ===
                                        "conclusion"
                                      }
                                      onToggle={() =>
                                        setDrawers((current) => ({
                                          ...current,
                                          conclusion: !current.conclusion,
                                        }))
                                      }
                                    >
                                      {separateTheoryContent &&
                                        renderDrawerContent("conclusion")}
                                    </ResearchTheoryDrawer>
                                  )}
                                </div>
                              </div>
                            )}
                            <footer
                              className="research-note-footer"
                              role="contentinfo"
                              aria-label={t("笔记信息")}
                            >
                              <ResearchWordCount note={note} />
                              <ResearchNoteReviewStatus
                                state={state}
                                note={note}
                                onChange={onChange}
                              />
                              <div className="research-note-times">
                                <ResearchNoteReviewTime note={note} />
                                {(manualSaveNote === note.id || (manualSave && library.status !== "saved")) && <span className="research-note-updated" role="status" data-testid="research-note-save-feedback"
                                  title={localizeError(library.error || library.cacheError)}>
                                  {library.cacheError ? t("保存异常") : library.status === "browser" ? t("浏览器中已保存") : librarySaveLabel(library)}
                                </span>}
                                <span className="research-note-updated" title={`${t("最近编辑：")}${new Date(note.updatedAt).toLocaleString(interfaceLocale(), { hour12: false })}`}>
                                  {t("最近编辑：")}<time dateTime={note.updatedAt}>
                                    {new Date(note.updatedAt).toLocaleString(
                                      interfaceLocale(),
                                      {
                                        hour12: false,
                                      },
                                    )}
                                  </time>
                                </span>
                              </div>
                              <span className="research-note-mode-status">
                                {readOnly ? t("只读查看") : t("编辑模式")}
                              </span>
                            </footer>
                          </section>
                          </WordCountScope>
                        </ResearchNoteLinkContext.Provider>
                      ) : (
                        <div className="research-reading-empty">
                          <BookOpen size={26} />
                          <p>{t("当前阅读笔记已关闭。")}</p>
                          <button
                            type="button"
                            onClick={() =>
                              setReading(createReadingPanes(note.id))
                            }
                          >
                            {t("重新打开当前笔记")}</button>
                          {windowActions}
                        </div>
                      ));
                        const targetNote = state.notes.find(
                          (note) => note.id === pane.noteId,
                        );
                        return targetNote && wrapReadingPane(pane.id, index, (
                            <ResearchReadingPane
                              key={pane.tabId ?? pane.id}
                              pane={pane}
                              note={targetNote}
                              state={state}
                              active={activeReadingPane?.id === pane.id}
                              target={
                                readingTarget?.paneId === pane.id
                                  ? readingTarget.target
                                  : undefined
                              }
                              onActivate={() => activateReadingPane(pane.id)}
                              onSelectBlockActions={selectBlockActions}
                              onClose={() => closeReading(pane.id)}
                              onDetach={() =>
                                setReading((current) =>
                                  detachReadingPane(current, pane.id),
                                )
                              }
                              onOpenNote={(id, blockId, source, atom) =>
                                openLinkedNote(pane.id, id, blockId, source, atom)
                              }
                              onPatchBlock={patchNoteBlock}
                              onInsertBlock={insertReadingBlock}
                              onChangeBlockType={changeReadingBlockType}
                              onDeleteBlock={(block, button, paneElement) => deleteBlock(block, button, targetNote.id, paneElement)}
                              canDeleteBlock={block => !containsReferencedFormula([block], targetNote.id)}
                              onCopyBlockMarkdown={copyReadingBlockMarkdown}
                              onCopyBlock={(noteId, blockId) => copyResearchBlock(noteId, blockId)}
                              onPasteBlock={pasteResearchBlock}
                              canPasteBlock={copiedResearchBlock?.libraryId === workspace.profile.id}
                              onSendBlockToAi={sendReadingBlockToAi}
                              onLibraryImageDrop={acceptLibraryImageDrop}
                              canInsertEvidence={!!citation}
                              onPatchTitle={(noteId, title) => {
                                const current = latestState.current;
                                if (!current.notes.some(item => item.id === noteId)) return;
                                onChange(updateResearchNote(current, noteId, { title }));
                              }}
                              onContentRef={(element) => {
                                if (element)
                                  readingContents.current.set(pane.id, element);
                                else readingContents.current.delete(pane.id);
                              }}
                            />
                        ));
                      })}
                      <ResearchReadingConnections
                        railRef={readingRail}
                        panes={synchronizedReading.panes}
                        notes={state.notes}
                      />
                    </div>
                  )}
                </div>
                <div ref={setAiReviewHost} className="mewiki-ai-review-host" />
                {outlineVisible && (
                  <>
                    {!mobile && <ResearchSidebarResize side="right" />}
                    {workspaceTabsSelected && <aside className="research-note-outline" aria-label={t('标签页管理')} onKeyDown={event => {
                      if (event.key !== 'Escape') return;
                      event.preventDefault(); event.stopPropagation(); closeOutline();
                    }}>
                      {!rightRibbon && <header>{rightHeaderTabs}</header>}
                      <ResearchWorkspaceTabs tabs={workspaceTabs} activeId={activeWorkspaceTabId} onSelect={selectWorkspaceTab} onClose={closeWorkspaceTab} />
                      {rightPinned && <footer className="research-right-sidebar-footer">{rightPanelControl}</footer>}
                    </aside>}
                    {outlineContentAvailable && (symbolBacklinksAvailable && selectedSymbol ? (
                      <ResearchSymbolBacklinks
                        hidden={aiDockSelected || workspaceTabsSelected}
                        tabs={!rightRibbon && !aiDockSelected && !workspaceTabsSelected ? rightHeaderTabs : undefined}
                        panelControls={rightPinned && !aiDockSelected && !workspaceTabsSelected ? rightPanelControl : undefined}
                        state={state}
                        entry={selectedSymbol}
                        onClose={closeOutline}
                        onOpenFormula={openRightPanelFormula}
                        recipe={recipePanel}
                        recipeActive={recipeActive}
                      />
                    ) : (
                      <ResearchOutline
                        hidden={aiDockSelected || workspaceTabsSelected}
                        tabs={!rightRibbon && !aiDockSelected && !workspaceTabsSelected ? rightHeaderTabs : undefined}
                        panelControls={rightPinned && !aiDockSelected && !workspaceTabsSelected ? rightPanelControl : undefined}
                        tab={rightContentTab}
                        headings={displayedOutline}
                        contentRef={
                          activeReadingPane?.id === "primary"
                            ? pageRef
                            : secondaryContentRef
                        }
                        onNavigate={navigateOutline}
                        onClose={closeOutline}
                        notes={state.notes}
                        noteId={outlinedNote.id}
                        contentId={activeReadingPane?.id}
                        onOpenNote={(id, blockId) => {
                          closeEdgePanel();
                          openLinkedNote(
                            activeReadingPane?.id ?? "primary",
                            id,
                            blockId,
                          );
                        }}
                        recipe={recipePanel}
                        recipeActive={recipeActive}
                      />
                    ))}
                  </>
                )}
                {aiPanel}
              </div>
            </ResearchTagTreeToolbarContext.Provider>
          )}
        </div>
        <AiFloatingLauncher key={`ai-launcher:${workspace.profile.id}`} libraryId={workspace.profile.id} expanded={aiOpen && !settingsSection && !pendingDeleteNote && (!aiDocked || (outlineVisible && aiDockSelected))}
          taskStatus={aiTaskStatus} hidden={mobileSidebarOpen || (aiDocked && outlineVisible && aiDockSelected && !settingsSection && !pendingDeleteNote)} disabled={settingsBusy || workspace.switching || !!pendingDeleteNote} buttonRef={aiToggleRef}
          onToggle={() => aiOpen && !settingsSection && (!aiDocked || (outlineVisible && aiDockSelected)) ? hideAiPanel() : openAiPanel()} />
        <AiSelectionToolbar key={workspace.profile.id} rootRef={readingRail} state={state} libraryId={workspace.profile.id}
          disabled={workspace.switching || library.busy || library.status === 'loading' || !!settingsSection || !showingNotes}
          getState={() => library.controller.getSnapshot().notebook}
          onSelect={attachAiSelection} onError={setImportError} />
        {(settingsSection || settingsVisited) && (
          <SettingsPage
            onBusyChange={setSettingsBusy}
            section={settingsSection}
            library={library}
            readOnly={readOnly}
            sidebarCollapsed={sidebarCollapsed}
            outlineCollapsed={outlineCollapsed}
            onReadOnlyChange={setReadOnly}
            onSidebarCollapsedChange={setSidebarCollapsed}
            onOutlineCollapsedChange={setOutlineCollapsed}
            onOpenHelp={openManual}
          />
        )}
        {noteEmbedInsertion && <ResearchNoteEmbedPicker state={state} ownerNoteId={noteEmbedInsertion.noteId} blockId={noteEmbedInsertion.blockId} targetContainer={noteEmbedInsertion.container ?? (noteEmbedInsertion.adjacentBlockId ? findResearchBlock(state.notes.find(item => item.id === noteEmbedInsertion.noteId)?.blocks ?? [], noteEmbedInsertion.adjacentBlockId)?.container : undefined)} onClose={() => setNoteEmbedInsertion(null)} onSelect={selection => {
          const pending = noteEmbedInsertion;
          setNoteEmbedInsertion(null);
          insertReadingNoteEmbed(pending, selection);
        }} />}
        {pendingDeleteNote && (
          <div
            className="research-delete-confirm-overlay"
            role="presentation"
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) {
                event.preventDefault();
                setPendingDeleteNoteId(null);
              }
            }}
          >
            <section
              ref={deleteDialogRef}
              className="research-delete-confirm-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="research-delete-confirm-title"
              data-testid="research-note-delete-confirmation"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setPendingDeleteNoteId(null);
                } else if (event.key === "Tab") {
                  const buttons =
                    deleteDialogRef.current?.querySelectorAll<HTMLButtonElement>(
                      "button:not(:disabled)",
                    );
                  if (!buttons?.length) return;
                  const first = buttons[0];
                  const last = buttons[buttons.length - 1];
                  if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last.focus();
                  } else if (
                    !event.shiftKey &&
                    document.activeElement === last
                  ) {
                    event.preventDefault();
                    first.focus();
                  }
                }
              }}
            >
              <h2 id="research-delete-confirm-title">{t("删除笔记")}</h2>
              <p className="research-delete-confirm-copy">
                {t("确定删除笔记")}{" "}
                <strong>《{pendingDeleteNote.title || t("未命名笔记")}》</strong>{" "}
                {t("及其中的全部内容吗？")}</p>
              <p className="research-delete-confirm-hint">{t("此操作无法撤销。")}</p>
              <div className="research-delete-confirm-actions">
                <button
                  ref={cancelDeleteRef}
                  className="research-small-button"
                  autoFocus
                  onClick={() => setPendingDeleteNoteId(null)}
                >
                  {t("取消")}</button>
                <button
                  className="research-small-button research-confirm-delete"
                  onClick={() => {
                    onChange(deleteResearchNote(state, pendingDeleteNote.id));
                    setPendingDeleteNoteId(null);
                  }}
                >
                  {t("确认删除")}</button>
              </div>
            </section>
          </div>
        )}
      </ResearchVariableRecipeContext.Provider>
      </ResearchPdfWindowProvider>
    </DeviceInspectorModal>
  );
}
