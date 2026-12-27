import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ArrowUpRight, Check, ChevronDown, Copy, Cpu, Eraser, Eye, FileText, GitCompareArrows, GitBranch, Info, LibraryBig, ListTree, MessageSquareText, Pencil, Play, RotateCcw, Settings2, Sparkles, Square, Undo2, X } from 'lucide-react';
import AiMascot from './AiMascot.tsx';
import * as localAiClient from '../ai/client.ts';
import type { AiClient } from '../ai/client.ts';
import { undoAiChange, type AiChange, type AiProposal } from '../ai/proposals.ts';
import { aiProposalTargetKey, applyAiProposalGroup } from '../ai/proposalGroup.ts';
import { withProposalDependencies } from '../ai/proposalDependencies.ts';
import { useAiReviewConfirmation } from './useAiReviewConfirmation.tsx';
import { rebaseAiReviewProposals, reviseAiProposal, type AiProposalAdjustment } from '../ai/reviewDecisions.ts';
import { runAiTask, type AiRunProgress } from '../ai/runner.ts';
import { createAiSession, isAiProposalApplied, readAiSession, type AiSession } from '../ai/session.ts';
import { aiMessageContextForEdit, beginAiChatTask, continueAiChatTask, copyAiConversationText, retryAiChatTask, forkAiChatBeforeMessage, type AiChatTask } from '../ai/chatActions.ts';
import { aiTextSelectionError, type AiTextSelection } from '../ai/textSelection.ts';
import { aiConversationHasContent, aiConversationTitle, identifyAiConversation, listAiConversations, touchAiConversation, type AiConversationSummary } from '../ai/conversations.ts';
import { openAiConversationStore, type AiConversationStore } from '../ai/conversationStore.ts';
import { openDiskAiConversationStore } from '../ai/diskConversationStore.ts';
import { externalSubmission, planExternalApprovals, recordExternalAdjustment, ReviewConflict, reviewMetadata, reviewSelection, submissionBatches, summarizeExternalReview, type ReviewBatch, type ReviewDecision } from '../ai/externalReviewBatch.ts';
import { finishAiUsage } from '../ai/usage.ts';
import { createAiToolContext } from '../ai/tools.ts';
import { enabledSimulationSource } from '../ai/simulationAccess.ts';
import { useIntegration } from '../integrations/IntegrationContext.ts';
import { loadPluginState } from '../plugins/registry.ts';
import { aiFailure, type AiFailure } from '../ai/failures.ts';
import type { AiExecutionStep } from '../ai/execution.ts';
import type { AiSettings } from '../ai/types.ts';
import { aiBlockReferenceAddress, aiCurrentReference, aiReferenceError, aiReferencedNoteIds, combineAiReferences, quickAiPrompts, resolveAiReference, type AiObjectReference } from '../ai/references.ts';
import { insertAiInlineReference, reconcileAiInlineReferences, type AiInlineReference, type AiInlineReferenceEditRange } from '../ai/inlineReferences.ts';
import { resolveAiComposerContext } from '../ai/composerContext.ts';
import { createAiLibraryGuidance, readAiLibraryGuidance, resolveAiGuidance, writeAiLibraryGuidance, type AiLibraryGuidance } from '../ai/skills.ts';
import type { AiProductModuleId } from '../ai/productCatalog.ts';
import { openLibraryNote } from '../domain/researchNoteLibraries.ts';
import { localizeError, t } from '../i18n/locale.ts';
import { useLocale } from '../i18n/react.ts';
import { useLibraryWorkspace } from '../state/LibraryWorkspaceContext.ts';
import type { ResearchLibrarySnapshot } from '../state/researchLibraryController.ts';
import { useResearchLibrary } from '../state/useResearchNotebook.ts';
import AiProposalReview from './AiProposalReview.tsx';
import AiReviewVersions from './AiReviewVersions.tsx';
import AiUsagePanel from './AiUsagePanel.tsx';
import AiMemoryPanel from './AiMemoryPanel.tsx';
import AiReferencePicker from './AiReferencePicker.tsx';
import AiSkillsPanel from './AiSkillsPanel.tsx';
import AiProductHelp from './AiProductHelp.tsx';
import { useAiAnchoredPopover } from './useAiAnchoredPopover.ts';
import AiConversationPanel from './AiConversationPanel.tsx';
import AiMaterials, { AiMaterialPreview } from './AiMaterials.tsx';
import { addAiMaterial, selectAiMaterials, type AiMaterial } from '../ai/materials.ts';
import { aiImageSize, aiImageUrl, AI_CONVERSATION_IMAGE_LIMIT, AI_IMAGE_COUNT_LIMIT, AI_IMAGE_TOTAL_LIMIT, type AiImage } from '../ai/images.ts';
import { prepareAiClipboardImage } from '../ai/clipboardImages.ts';
import { aiEditReviewKey } from '../ai/editTask.ts';
import { aiSectionReview } from '../ai/noteSections.ts';
import { isMeWikiManualNote } from '../domain/meWikiManual.ts';
import { AI_SESSION_PROPOSAL_LIMIT } from '../ai/limits.ts';
import { nativeOperationLabel } from './aiNativeLabels.ts';
import ResearchMarkdown from './ResearchMarkdown.tsx';
import { ResearchNoteLinkContext } from './ResearchNoteLinkContext.ts';
import type { ResearchNoteAtomAddress } from '../domain/researchNoteAtoms.ts';
import { AiDraftReferences, AiRowReference } from './AiRowReference.tsx';
import './AiWorkspace.css';

function AiImagePreviews({ images, onRemove, disabled }: { images: AiImage[]; onRemove?: (index: number) => void; disabled?: boolean }) {
  return <div className="mewiki-ai-screenshots" role="group" aria-label={onRemove ? t('待发送截图') : t('消息截图')}>
    {images.map((image, index) => <div className="mewiki-ai-screenshot" key={index}>
      <img src={aiImageUrl(image)} alt={t`截图 ${index + 1}`} loading={onRemove ? 'eager' : 'lazy'} />
      {onRemove && <button type="button" data-ui="icon-action" aria-label={t`移除截图 ${index + 1}`} title={t`移除截图 ${index + 1}`} disabled={disabled} onClick={() => onRemove(index)}><X size={13} /></button>}
    </div>)}
  </div>;
}

function restoreSession(libraryId: string): AiSession {
  try { return identifyAiConversation(readAiSession(libraryId, localStorage)); }
  catch { return identifyAiConversation(createAiSession(libraryId)); }
}
function updatePromptText(session: AiSession, draft: string, edit?: AiInlineReferenceEditRange): AiSession {
  const inlineReferences = reconcileAiInlineReferences(session.draft ?? '', draft, session.inlineReferences ?? [], edit);
  const removedLastReference = !!session.inlineReferences?.length && !inlineReferences.length;
  return { ...session, draft, inlineReferences, referenceMode: removedLastReference ? 'explicit' : session.referenceMode };
}
function errorMessage(cause: unknown): string {
  if (cause instanceof TypeError) return '网络连接失败，请检查连接后重试。';
  return cause instanceof Error ? cause.message : 'AI 任务失败，请稍后重试。';
}
function finishSession(session: AiSession, status: AiSession['status'], error = '', failure?: AiFailure): AiSession {
  const last = session.history.at(-1);
  const history = session.output && last?.role !== 'assistant'
    ? [...session.history, { role: 'assistant' as const, content: session.output, providerName: session.providerName, model: session.model, contextKey: session.contextKey }]
    : session.history;
  return { ...session, status, failure, steps: session.steps?.map(step => step.status === 'running' ? { ...step, status: 'interrupted' } : step), history: history.map((message, index) => index === history.length - 1 && message.role === 'assistant' ? { ...message, status } : message), error, usageHistory: finishAiUsage(session, status) };
}
function unavailableReason(snapshot: ResearchLibrarySnapshot, readOnly: boolean, switching: boolean): string {
  if (switching) return '资料库正在切换，请稍后重试。';
  if (readOnly) return '当前为只读模式，切换到编辑模式后可应用建议。';
  if (snapshot.busy || snapshot.status === 'loading') return '资料库尚未准备好，请稍后重试。';
  if (snapshot.status === 'error' || snapshot.status === 'conflict') return snapshot.error || '请先处理资料库的保存错误或冲突。';
  return snapshot.cacheError;
}
function proposalLabel(proposal: AiProposal): string {
  if (proposal.kind === 'native') return nativeOperationLabel(proposal.edit.action, proposal.before === null);
  if (proposal.kind === 'create') return t('创建笔记');
  if (proposal.kind === 'append') return t('追加内容');
  if (proposal.kind === 'replace-text') return t('修改文字块');
  if (proposal.kind === 'delete-text') return t('删除文字块');
  return proposal.before ? t('修改术语') : t('创建术语');
}
function toolLabel(tool: string): string {
  const separator = tool.indexOf(':');
  const name = separator < 0 ? tool : tool.slice(0, separator);
  const labels: Record<string, string> = {
    get_capabilities: t('读取能力'), get_product_help: t('查阅功能帮助'), list_notes: t('浏览笔记'), search_notes: t('检索笔记'),
    read_note: t('阅读原文'), search_dictionary: t('查询词典'),
    search_literature: t('搜索文献'), read_literature_entry: t('读取文献完整资料'), make_literature_reference: t('生成行内文献角标'),
    propose_note: t('准备笔记建议'), propose_term: t('准备术语建议'),
    read_block: t('读取内容块'), read_dictionary_entry: t('读取完整词条'), read_theory_maps: t('读取理论地图'),
    get_edit_schema: t('读取操作字段'), propose_edit: t('准备内容建议'),
    list_materials: t('浏览辅助材料'), search_materials: t('检索辅助材料'), read_material: t('阅读辅助材料'),
    read_note_sections: t('阅读章节'), update_edit_task: t('保存编辑进度'),
    search_experiments: t('检索实验'), list_runs: t('查阅运行记录'), read_experiment: t('读取实验配置'),
    read_results: t('读取仿真结果'), make_experiment_link: t('生成实验链接'),
  };
  const label = labels[name] ?? name;
  return separator < 0 ? label : `${label} · ${localizeError(tool.slice(separator + 1).trim())}`;
}
function TextOutput({ text, markdown = false }: { text: string; markdown?: boolean }) {
  return <div className={`mewiki-ai-text-output${markdown ? ' research-markdown' : ''}`}>{markdown ? <ResearchMarkdown text={text} /> : text}</div>;
}
function latestChange(changes: AiChange[], change: AiChange): boolean {
  return changes.findLast(item => item.target === change.target && item.targetId === change.targetId)?.proposalId === change.proposalId;
}

export type AiComposerAttachment = { id: string; selection: AiTextSelection } | { id: string; libraryId: string; reference: AiObjectReference };

export default function AiWorkspace({ client = localAiClient, readOnly, reviewHost, reviewControls, reviewActions, panelHidden = false, settingsOpen = false, onTaskStatusChange, onClose, onSettings, onOpenNote, onOpenReference, selectionRequest, onSelectionConsumed }: {
  client?: AiClient;
  readOnly: boolean; reviewHost: HTMLElement | null; reviewControls?: ReactNode; reviewActions?: ReactNode; onClose: () => void; onSettings: () => void;
  panelHidden?: boolean; settingsOpen?: boolean; onTaskStatusChange?: (status: AiSession['status']) => void;
  onOpenNote: (noteId: string, blockId?: string, source?: HTMLElement, atom?: ResearchNoteAtomAddress) => void;
  onOpenReference?: (reference: AiObjectReference) => void;
  selectionRequest?: AiComposerAttachment;
  onSelectionConsumed?: (id: string) => void;
}) {
  useLocale();
  const workspace = useLibraryWorkspace();
  const integration = useIntegration();
  const library = useResearchLibrary();
  const { controller } = library;
  const libraryId = workspace.profile.id;
  const footerPreferenceKey = `mewiki:library:${encodeURIComponent(libraryId)}:ai-footer-collapsed:v1`;
  const [footerCollapsed, setFooterCollapsed] = useState(() => {
    try { return localStorage.getItem(footerPreferenceKey) === 'true'; } catch { return false; }
  });
  useEffect(() => { try { localStorage.setItem(footerPreferenceKey, String(footerCollapsed)); } catch { /* Keep the footer usable without saved preferences. */ } }, [footerCollapsed, footerPreferenceKey]);
  const reviewLocation = JSON.stringify([library.notebook.view, library.notebook.activeNoteId, library.notebook.activeSymbolId, library.notebook.activeTermId, library.notebook.theoryMaps?.activeMapId]);
  const reviewLocationRef = useRef(reviewLocation);
  const [session, setSession] = useState(() => identifyAiConversation(createAiSession(libraryId)));
  useEffect(() => { onTaskStatusChange?.(session.status); }, [onTaskStatusChange, session.status]);
  const sessionRef = useRef(session);
  const [savedConversations, setSavedConversations] = useState<AiConversationSummary[] | null>(null);
  const [activePanel, setActivePanel] = useState<'history' | 'usage' | 'model' | 'quick' | 'memory' | 'references' | 'skills' | 'help' | null>(null);
  const popoverRoot = useRef<HTMLElement>(null);
  const closePopover = () => {
    const trigger = popoverRoot.current?.querySelector<HTMLElement>('[data-ai-popover-anchor]');
    setActivePanel(null); trigger?.focus({ preventScroll: true });
  };
  const [guidanceState, setGuidanceState] = useState(() => {
    try { return { value: readAiLibraryGuidance(libraryId, localStorage), error: '' }; }
    catch (cause) { return { value: createAiLibraryGuidance(libraryId), error: errorMessage(cause) }; }
  });
  const mentionRange = useRef<{ start: number; end: number } | null>(null);
  const [mentionQuery, setMentionQuery] = useState('');
  useAiAnchoredPopover(popoverRoot, activePanel, mentionQuery);
  const [visibleHistory, setVisibleHistory] = useState({ id: session.conversationId, count: 40 });
  const olderScroll = useRef<{ top: number; height: number } | null>(null);
  const [retryClock, setRetryClock] = useState(() => Date.now());
  const retryAt = session.failure?.retryAt ?? 0;
  const retrySeconds = Math.max(0, Math.ceil((retryAt - retryClock) / 1000));
  useEffect(() => {
    const update = setTimeout(() => setRetryClock(Date.now()), 0);
    if (retryAt <= Date.now()) return () => clearTimeout(update);
    const timer = setInterval(() => { setRetryClock(Date.now()); if (Date.now() >= retryAt) clearInterval(timer); }, 250);
    return () => { clearTimeout(update); clearInterval(timer); };
  }, [retryAt, session.conversationId]);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState('');
  const [settingsAttempt, setSettingsAttempt] = useState(0);
  const [providerId, setProviderId] = useState('');
  const [model, setModel] = useState('');
  const prompt = session.draft ?? '';
  const [storageError, setStorageError] = useState('');
  const [storageReady, setStorageReady] = useState(false);
  const [storageAttempt, setStorageAttempt] = useState(0);
  const [legacyWarning, setLegacyWarning] = useState(false);
  const [conversationError, setConversationError] = useState('');
  const [historyConflict, setHistoryConflict] = useState<ReviewConflict>();
  const [applyingReviews, setApplyingReviews] = useState(false);
  const [historyReviewsEnabled, setHistoryReviewsEnabled] = useState(false);
  const { confirmRelated, confirmation } = useAiReviewConfirmation(library.notebook.notes);
  const [actionError, setActionError] = useState('');
  const [imagePasteError, setImagePasteError] = useState('');
  const [imagePastePending, setImagePastePending] = useState(false);
  const pastingImage = useRef(false);
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState('');
  const [mutating, setMutating] = useState(false);
  const [materialImporting, setMaterialImporting] = useState(false);
  const [materialPreview, setMaterialPreview] = useState<AiMaterial | null>(null);
  const [adjustingIds, setAdjustingIds] = useState<string[]>([]);
  const adjustingChanged = useCallback((id: string, editing: boolean) => setAdjustingIds(ids => editing ? ids.includes(id) ? ids : [...ids, id] : ids.includes(id) ? ids.filter(item => item !== id) : ids), []);
  const [clearing, setClearing] = useState(false);
  const [previewSelection, setPreviewSelection] = useState<{ id: string; location: string; focus?: number; versions?: boolean } | null>(null);
  const reviewFocus = useRef(0);
  const [liveDraft, setLiveDraft] = useState<AiProposal | null>(null);
  const [liveFollowing, setLiveFollowing] = useState(false);
  const liveFollow = useRef(false);
  const draftRef = useRef<AiProposal | null>(null);
  const lastGenerated = useRef<AiProposal | null>(null);
  const [previousPanelHidden, setPreviousPanelHidden] = useState(panelHidden);
  if (previousPanelHidden !== panelHidden) {
    setPreviousPanelHidden(panelHidden);
    if (panelHidden) {
      setPreviewSelection(null); setLiveFollowing(false);
      setActivePanel(null); setMaterialPreview(null); setClearing(false);
    }
  }
  useLayoutEffect(() => { if (panelHidden) liveFollow.current = false; }, [panelHidden]);
  const previewId = previewSelection?.location === reviewLocation ? previewSelection.id : null;
  const [previousReviewLocation, setPreviousReviewLocation] = useState(reviewLocation);
  if (previousReviewLocation !== reviewLocation) {
    setPreviousReviewLocation(reviewLocation);
    setPreviewSelection(null); setLiveFollowing(false); setLiveDraft(null);
  }
  useLayoutEffect(() => { reviewLocationRef.current = reviewLocation; liveFollow.current = false; draftRef.current = null; }, [reviewLocation]);
  const previewTrigger = useRef<HTMLButtonElement | null>(null);
  const [following, setFollowing] = useState(true);
  const historyRef = useRef<HTMLDivElement | null>(null);
  const historyContentRef = useRef<HTMLDivElement | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const lastPromptSelection = useRef<{ text: string; start: number; end: number } | null>(null);
  const pendingReferenceCaret = useRef<number | null>(null);
  const pendingMessageReferenceCaret = useRef<number | null>(null);
  const composerContentRef = useRef<HTMLDivElement | null>(null);
  const toggleFooter = () => { setActivePanel(null); setFooterCollapsed(value => !value); };
  const editRef = useRef<HTMLTextAreaElement | null>(null);
  const promptInputEdit = useRef<{ before: string; range: AiInlineReferenceEditRange } | null>(null);
  const messageInputEdit = useRef<{ before: string; range: AiInlineReferenceEditRange } | null>(null);
  const editTriggerRef = useRef<HTMLButtonElement | null>(null);
  const modelMenuRef = useRef<HTMLDetailsElement | null>(null);
  const quickMenuRef = useRef<HTMLDivElement | null>(null);
  const quickTriggerRef = useRef<HTMLButtonElement | null>(null);
  const consumedSelection = useRef('');
  const followLatest = useRef(true);
  const composing = useRef(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const request = useRef<AbortController | null>(null);
  const writeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const conversationStore = useRef<AiConversationStore | null>(null);
  const historyRequest = useRef(0);
  const savedSnapshot = useRef<AiSession | null>(null);
  const mutatingRef = useRef(false);
  const access = useRef({ readOnly, switching: workspace.switching });
  useLayoutEffect(() => { access.current = { readOnly, switching: workspace.switching }; }, [readOnly, workspace.switching]);

  const persist = useCallback(async (value: AiSession): Promise<boolean> => {
    const store = conversationStore.current;
    if (!store) return false;
    try {
      await store.save(value);
      savedSnapshot.current = value;
      if (mounted.current) setStorageError('');
      return true;
    } catch (cause) {
      if (mounted.current) setStorageError(errorMessage(cause));
      return false;
    }
  }, []);
  const publish = useCallback((update: AiSession | ((current: AiSession) => AiSession), save: 'now' | 'later' | 'none' = 'later') => {
    const previous = sessionRef.current;
    const value = typeof update === 'function' ? update(previous) : update;
    const next = save === 'none' ? value : touchAiConversation(value);
    sessionRef.current = next;
    if (mounted.current) setSession(next);
    if (save === 'none') return;
    if (next.status !== 'running' || next.draft !== previous.draft || next.draftImages !== previous.draftImages || next.messageEdit !== previous.messageEdit) conversationStore.current?.stage(next, save === 'now');
    if (save === 'now') {
      if (writeTimer.current !== null) clearTimeout(writeTimer.current);
      writeTimer.current = null;
      void persist(next);
    } else if (writeTimer.current === null) {
      writeTimer.current = setTimeout(() => {
        writeTimer.current = null;
        if (!mutatingRef.current) void persist(sessionRef.current);
      }, 250);
    }
  }, [persist]);
  function setPrompt(draft: string, edit?: AiInlineReferenceEditRange) { publish(current => updatePromptText(current, draft, edit)); }
  const openHistory = useCallback(async (open: boolean) => {
    const token = ++historyRequest.current;
    if (!open) { setActivePanel(panel => panel === 'history' ? null : panel); return; }
    const store = conversationStore.current;
    if (!store || mutatingRef.current) return;
    setConversationError(''); setActionError(''); setHistoryConflict(undefined);
    setSavedConversations(null);
    setActivePanel('history');
    try {
      const sessions = await store.list();
      if (mounted.current && historyRequest.current === token) setSavedConversations(sessions);
    } catch (cause) {
      if (mounted.current && historyRequest.current === token) setConversationError(errorMessage(cause));
    }
  }, []);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        let recovery: Storage | undefined;
        try { recovery = sessionStorage; } catch { /* Tab recovery is optional. */ }
        const store = client === localAiClient
          ? await openDiskAiConversationStore(libraryId, recovery)
          : await openAiConversationStore(libraryId, localStorage, recovery);
        if (!active) return;
        conversationStore.current = store;
        setHistoryReviewsEnabled(!!store.reviews);
        savedSnapshot.current = store.recovered ? null : store.session;
        publish(store.session, 'none');
        setLegacyWarning(!!store.legacyWarning);
        setStorageReady(true); setStorageError('');
        if (store.recovered) void persist(store.session);
      } catch (cause) {
        if (!active) return;
        if (client !== localAiClient) publish(restoreSession(libraryId), 'none');
        setStorageError(errorMessage(cause));
      }
    })();
    return () => { active = false; };
  }, [client, libraryId, storageAttempt, publish, persist]);
  const openUsage = useCallback((open: boolean) => setActivePanel(panel => open ? 'usage' : panel === 'usage' ? null : panel), []);
  useEffect(() => {
    const flush = () => {
      if (writeTimer.current !== null) clearTimeout(writeTimer.current);
      writeTimer.current = null;
      if (!mutatingRef.current && savedSnapshot.current !== sessionRef.current) {
        conversationStore.current?.stage(sessionRef.current, true);
        void persist(sessionRef.current);
      }
    };
    const onVisibilityChange = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [persist]);
  const dispose = useCallback(() => {
    mounted.current = false; generation.current++; request.current?.abort(); request.current = null;
    if (writeTimer.current !== null) clearTimeout(writeTimer.current);
    writeTimer.current = null;
    const current = sessionRef.current;
    const latest = current.status === 'running' ? finishSession(current, 'interrupted') : current;
    if (!mutatingRef.current && savedSnapshot.current !== latest) void persist(latest);
    sessionRef.current = latest;
  }, [persist]);

  useEffect(() => { mounted.current = true; return dispose; }, [dispose]);
  useEffect(() => {
    if (!storageReady || !storageError) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (savedSnapshot.current === sessionRef.current) return;
      event.preventDefault(); event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [storageReady, storageError]);
  useEffect(() => {
    if (!storageReady || mutating || !selectionRequest || consumedSelection.current === selectionRequest.id || ('selection' in selectionRequest ? selectionRequest.selection.libraryId : selectionRequest.libraryId) !== libraryId) return;
    consumedSelection.current = selectionRequest.id;
    onSelectionConsumed?.(selectionRequest.id);
    setActivePanel(null); setActionError(''); setClearing(false);
    if ('reference' in selectionRequest) {
      const current = sessionRef.current, draft = current.draft ?? '', lastSelection = lastPromptSelection.current;
      const item = resolveAiReference(controller.getSnapshot().notebook, selectionRequest.reference);
      const range = lastSelection?.text === draft ? lastSelection : { start: draft.length, end: draft.length };
      try {
        if (!item) throw new Error(t('引用对象不可用'));
        const result = insertAiInlineReference(draft, current.inlineReferences ?? [], item, range.start, range.end);
        const next = { ...current, draft: result.text, inlineReferences: result.references, referenceMode: current.referenceMode ?? 'auto' as const };
        resolveAiComposerContext(controller.getSnapshot().notebook, next);
        pendingReferenceCaret.current = result.caret;
        publish(next, 'now');
      } catch (cause) { setActionError(errorMessage(cause)); }
      return;
    }
    publish(current => ({ ...current, selection: selectionRequest.selection, libraryScope: undefined, referenceMode: current.referenceMode ?? 'auto' }));
    requestAnimationFrame(() => { if (mounted.current) (sessionRef.current.messageEdit ? editRef.current : promptRef.current)?.focus({ preventScroll: true }); });
  }, [selectionRequest, libraryId, controller, publish, onSelectionConsumed, storageReady, mutating]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(''), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (settingsOpen) return;
    const abort = new AbortController();
    void client.getAiSettings(abort.signal).then(value => {
      if (!mounted.current || abort.signal.aborted) return;
      const selected = value.providers.find(item => item.id === value.defaultProviderId) ?? value.providers[0];
      setSettings(value); setSettingsError(''); setProviderId(selected?.id ?? ''); setModel(selected?.model ?? '');
    }).catch(cause => {
      if (mounted.current && !abort.signal.aborted) setSettingsError(errorMessage(cause));
    }).finally(() => { if (mounted.current && !abort.signal.aborted) setSettingsLoading(false); });
    return () => {
      abort.abort();
    };
  }, [settingsAttempt, client, settingsOpen]);

  const provider = settings?.providers.find(item => item.id === providerId);
  const running = session.status === 'running';
  const blockedReason = unavailableReason(library, readOnly, workspace.switching);
  const currentReference = aiCurrentReference(library.notebook);
  const currentObject = currentReference && resolveAiReference(library.notebook, currentReference);
  const referenceTypeLabels = { note: t('当前笔记'), symbol: t('当前符号'), term: t('当前术语'), map: t('当前地图'), module: t('功能模块'), block: t('内容块') };
  const currentScopeLabel = currentReference ? referenceTypeLabels[currentReference.kind] : t('当前页面');
  const composerContext = (() => {
    try { return { value: resolveAiComposerContext(library.notebook, session), error: '' }; }
    catch (cause) { return { value: undefined, error: errorMessage(cause) }; }
  })();
  const draftReferences = composerContext.value?.references ?? [...new Map([...(session.references ?? []), ...(session.inlineReferences ?? []).map(item => item.reference)].map(item => [`${item.kind}:${item.id}`, item])).values()];
  const visibleReferences = composerContext.value?.implicit ? draftReferences : session.references ?? [];
  const noteCount = composerContext.value?.noteIds.length ?? 0;
  const modelScopeInfo = `${t('选定资料会发送给所选服务，请按需要选择范围。')}${session.libraryScope ? ` ${t('整库范围不包含使用手册。')}` : ''}`;
  const selectionError = session.selection ? aiTextSelectionError(library.notebook, libraryId, session.selection) : '';
  const availableToRun = storageReady && !running && !materialImporting && !imagePastePending && !mutating && !clearing && !adjustingIds.length && !workspace.switching && !library.busy && !['loading', 'error', 'conflict'].includes(library.status);
  const readyToRun = availableToRun && !session.messageEdit && session.proposals.length < AI_SESSION_PROPOSAL_LIMIT;
  const materialError = (() => { try { selectAiMaterials(session.materials ?? [], session.activeMaterialIds ?? []); return ''; } catch (cause) { return errorMessage(cause); } })();
  const referenceError = session.inlineReferencesInvalid ? '句内引用已失效，请检查引用文字后重新选择。' : composerContext.error || aiReferenceError(library.notebook, draftReferences);
  const guidance = (() => { try { return { value: resolveAiGuidance(guidanceState.value, session.skillIds ?? []), error: guidanceState.error }; } catch (cause) { return { value: undefined, error: errorMessage(cause) }; } })();
  const waitingForProvider = retrySeconds > 0 && provider?.id === session.lastRequest?.providerId;
  const editTargetId = noteCount === 1 && composerContext.value?.noteIds[0];
  const editTarget = editTargetId ? library.notebook.notes.find(note => note.id === editTargetId) : undefined;
  const longEditEligible = !!editTarget && !isMeWikiManualNote(editTarget) && !session.selection && composerContext.value?.scope !== 'library' && !draftReferences.some(reference => reference.kind === 'block');
  const canRun = !!provider && !!model.trim() && (session.longEdit ? longEditEligible && !!prompt.trim() : !!prompt.trim() || !!session.draftImages?.length) && readyToRun && !selectionError && !materialError && !referenceError && !guidance.error && !waitingForProvider;
  const retryAvailable = !session.messageEdit && !!session.lastRequest && ['error', 'interrupted', 'cancelled'].includes(session.status);
  const taskCanContinue = !!session.editTask && !session.editTask.completed && !!session.lastRequest && ['complete', 'partial', 'interrupted', 'cancelled', 'error'].includes(session.status);
  const continueAvailable = !session.messageEdit && (taskCanContinue || session.status === 'partial' && !!session.lastRequest && !!session.checkpoint);
  const editedSelection = session.messageEdit && session.history[session.messageEdit.index]?.selection;
  const editSelectionError = editedSelection ? aiTextSelectionError(library.notebook, libraryId, editedSelection) : '';
  const editedContext = (() => {
    try { return { value: session.messageEdit ? aiMessageContextForEdit(session, session.messageEdit.index) : undefined, error: '' }; }
    catch (cause) { return { value: undefined, error: errorMessage(cause) }; }
  })();
  const recoveredEditReferences = editedContext.value?.references.filter(reference => !session.history[session.messageEdit!.index].references?.some(item => item.kind === reference.kind && item.id === reference.id)) ?? [];
  const canResend = availableToRun && !!provider && !!model.trim() && !!session.messageEdit && (!!session.messageEdit.content.trim() || !!session.history[session.messageEdit.index]?.images?.length) && !session.messageEdit.inlineReferencesInvalid && !editSelectionError && !editedContext.error && !guidance.error && !waitingForProvider;
  const editIndex = session.messageEdit?.index;
  useLayoutEffect(() => {
    const caret = pendingReferenceCaret.current, input = promptRef.current;
    if (caret === null || !input) return;
    pendingReferenceCaret.current = null;
    input.focus({ preventScroll: true }); input.setSelectionRange(caret, caret);
  }, [prompt, session.inlineReferences, session.conversationId]);
  useLayoutEffect(() => {
    const caret = pendingMessageReferenceCaret.current, input = editRef.current;
    if (caret === null || !input) return;
    pendingMessageReferenceCaret.current = null;
    input.focus({ preventScroll: true }); input.setSelectionRange(caret, caret);
  }, [session.messageEdit]);
  useLayoutEffect(() => {
    promptInputEdit.current = null; messageInputEdit.current = null;
    const track = (input: HTMLTextAreaElement | null, pending: typeof promptInputEdit, editing = false) => {
      if (!input) return () => {};
      const remember = (event: Event) => { pending.current = { before: input.value, range: { start: input.selectionStart, end: input.selectionEnd, inputType: (event as InputEvent).inputType } }; };
      // React does not emit onChange when native replacement leaves the displayed text identical.
      const unchangedReplacement = () => {
        const edit = pending.current;
        if (!edit || edit.before !== input.value || edit.range.start === edit.range.end) return;
        pending.current = null;
        publish(current => {
          if (editing) {
            const draft = current.messageEdit;
            if (!draft || draft.content !== edit.before) return current;
            const original = current.history[draft.index];
            const refs = draft.inlineReferences ?? reconcileAiInlineReferences(original.content, draft.content, original.inlineReferences ?? []);
            return { ...current, messageEdit: { ...draft, inlineReferences: reconcileAiInlineReferences(edit.before, input.value, refs, edit.range) } };
          }
          return current.draft === edit.before ? updatePromptText(current, input.value, edit.range) : current;
        });
      };
      input.addEventListener('beforeinput', remember);
      input.addEventListener('input', unchangedReplacement);
      return () => { input.removeEventListener('beforeinput', remember); input.removeEventListener('input', unchangedReplacement); };
    };
    const untrackPrompt = track(promptRef.current, promptInputEdit), untrackMessage = track(editRef.current, messageInputEdit, true);
    return () => { untrackPrompt(); untrackMessage(); };
  }, [editIndex, session.conversationId, publish]);
  useLayoutEffect(() => {
    if (editIndex === undefined || !editRef.current) return;
    const input = editRef.current;
    let pending = 0;
    const focusWhenAvailable = () => {
      if (!input.isConnected || !input.getClientRects().length || input.closest('[inert], [hidden], dialog:not([open])')) return;
      input.focus(); input.setSelectionRange(input.value.length, input.value.length);
      if (document.activeElement === input) observer.disconnect();
    };
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(focusWhenAvailable);
    });
    // Restored drafts mount before the native dialog opens and local fonts release inert.
    for (let ancestor: HTMLElement | null = input; ancestor; ancestor = ancestor.parentElement) {
      observer.observe(ancestor, { attributes: true, attributeFilter: ['open', 'inert', 'hidden'] });
    }
    focusWhenAvailable();
    return () => { observer.disconnect(); cancelAnimationFrame(pending); };
  }, [editIndex, session.conversationId]);

  useLayoutEffect(() => {
    const input = promptRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }, [prompt]);

  const revealPrompt = useCallback(() => {
    const content = composerContentRef.current, input = promptRef.current;
    if (!content || !input || document.activeElement !== input || content.scrollHeight <= content.clientHeight) return;
    const bounds = content.getBoundingClientRect(), field = input.getBoundingClientRect();
    if (field.bottom > bounds.bottom) content.scrollTop += field.bottom - bounds.bottom;
    else if (field.top < bounds.top) content.scrollTop -= bounds.top - field.top;
  }, []);
  useLayoutEffect(() => {
    const content = composerContentRef.current, input = promptRef.current;
    if (!content || !input) return;
    const observer = new ResizeObserver(revealPrompt);
    observer.observe(content); observer.observe(input);
    return () => observer.disconnect();
  }, [revealPrompt, session.conversationId]);
  useLayoutEffect(() => {
    const history = historyRef.current;
    if (!session.messageEdit && followLatest.current && history?.clientHeight) history.scrollTop = history.scrollHeight;
  }, [session, settingsLoading, settingsError, blockedReason, storageError, actionError, notice]);
  useLayoutEffect(() => {
    const history = historyRef.current, anchor = olderScroll.current;
    if (history && anchor) { history.scrollTop = anchor.top + history.scrollHeight - anchor.height; olderScroll.current = null; }
  }, [visibleHistory]);
  useEffect(() => {
    const history = historyRef.current;
    const content = historyContentRef.current;
    if (!history || !content) return;
    const observer = new ResizeObserver(() => {
      if (!sessionRef.current.messageEdit && followLatest.current && history.clientHeight) history.scrollTop = history.scrollHeight;
    });
    observer.observe(history); observer.observe(content);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const menu = modelMenuRef.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) setActivePanel(panel => panel === 'model' ? null : panel);
      const quick = quickMenuRef.current;
      if (quick && event.target instanceof Node && !quick.contains(event.target)) setActivePanel(panel => panel === 'quick' ? null : panel);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  function scrollToLatest() {
    followLatest.current = true; setFollowing(true);
    const history = historyRef.current;
    if (history) history.scrollTop = history.scrollHeight;
  }

  function close() {
    generation.current++; request.current?.abort(); request.current = null;
    if (sessionRef.current.status === 'running') publish(current => finishSession(current, 'interrupted'), 'now');
    onClose();
  }
  function stop() {
    if (sessionRef.current.status !== 'running') return;
    generation.current++; request.current?.abort(); request.current = null;
    finishLiveDraft();
    publish(current => finishSession(current, 'cancelled'), 'now');
  }
  function editMessage(index: number, trigger: HTMLButtonElement) {
    if (!storageReady || mutatingRef.current || clearing || adjustingIds.length || workspace.switching || library.busy || sessionRef.current.messageEdit) return;
    const message = sessionRef.current.history[index];
    if (message?.role !== 'user' || message.content.length > 12000) return;
    stop(); closeReview(); editTriggerRef.current = trigger; setActionError(''); setActivePanel(null);
    publish(current => ({ ...current, messageEdit: { index, content: message.content, inlineReferences: message.inlineReferences ?? [], inlineReferencesInvalid: message.inlineReferencesInvalid } }), 'now');
  }
  function cancelMessageEdit() {
    if (!storageReady || mutatingRef.current) return;
    setActivePanel(panel => panel === 'references' ? null : panel);
    publish(current => ({ ...current, messageEdit: undefined })); setActionError('');
    requestAnimationFrame(() => editTriggerRef.current?.isConnected ? editTriggerRef.current.focus({ preventScroll: true }) : promptRef.current?.focus({ preventScroll: true }));
  }
  async function saveBeforeChanging(next: AiSession): Promise<boolean> {
    if (!conversationStore.current || mutatingRef.current) return false;
    if (writeTimer.current !== null) clearTimeout(writeTimer.current);
    writeTimer.current = null;
    mutatingRef.current = true; setMutating(true);
    try {
      const value = touchAiConversation(next);
      if (!await persist(value) || !mounted.current) return false;
      publish(value, 'none');
      return true;
    } finally { mutatingRef.current = false; if (mounted.current) setMutating(false); }
  }
  async function activateConversation(target: AiSession | string, current = sessionRef.current): Promise<boolean> {
    const store = conversationStore.current;
    if (!store || mutatingRef.current || adjustingIds.length || clearing && (typeof target === 'string' || target.conversationId !== current.conversationId)) return false;
    generation.current++; request.current?.abort(); request.current = null;
    if (writeTimer.current !== null) clearTimeout(writeTimer.current);
    writeTimer.current = null;
    const stopped = current.status === 'running' ? touchAiConversation(finishSession(current, 'interrupted')) : current;
    if (stopped !== current) { finishLiveDraft(); publish(stopped, 'none'); }
    mutatingRef.current = true; setMutating(true); setConversationError('');
    let next: AiSession;
    try { next = await store.activate(stopped, typeof target === 'string' ? target : touchAiConversation(target)); }
    catch (cause) {
      if (mounted.current) {
        const error = errorMessage(cause);
        if (activePanel === 'history') setConversationError(error);
        else setActionError(error);
        if (savedSnapshot.current !== sessionRef.current) void persist(sessionRef.current);
      }
      return false;
    } finally { mutatingRef.current = false; if (mounted.current) setMutating(false); }
    if (!mounted.current) return false;
    savedSnapshot.current = next;
    followLatest.current = true; setFollowing(true);
    publish(next, 'none'); setStorageError(''); setActionError(''); setImagePasteError(''); setNotice(''); setCopied(''); setClearing(false); setPreviewSelection(null); setMaterialPreview(null); setActivePanel(null); setAdjustingIds([]);
    pauseLiveReview(); setLiveDraft(null); draftRef.current = null; lastGenerated.current = null;
    requestAnimationFrame(() => { if (mounted.current) (sessionRef.current.messageEdit ? editRef.current : promptRef.current)?.focus({ preventScroll: true }); });
    return true;
  }
  function newConversation() {
    if (mutatingRef.current) return;
    if (!aiConversationHasContent(sessionRef.current)) { setActivePanel(null); promptRef.current?.focus(); return; }
    void activateConversation(identifyAiConversation(createAiSession(libraryId)));
  }
  function clearSession() {
    const current = sessionRef.current;
    const blank = identifyAiConversation(createAiSession(libraryId), current.conversationId);
    const submission = externalSubmission(current);
    if (!submission) { void activateConversation(blank); return; }
    const ids = new Set(submission.proposals.map(item => item.id));
    void activateConversation({ ...blank, conversationTitle: current.conversationTitle, proposals: submission.proposals,
      sourceIds: [...new Set(submission.proposals.map(item => item.targetId))], externalReview: reviewMetadata(current),
      changes: current.changes.filter(item => ids.has(item.proposalId)), appliedIds: current.appliedIds.filter(id => ids.has(id)),
      mergedIds: current.mergedIds?.filter(id => ids.has(id)), rejectedIds: current.rejectedIds?.filter(id => ids.has(id)) });
  }
  function selectConversation(target: AiConversationSummary) {
    if (mutatingRef.current) return;
    if (target.conversationId === sessionRef.current.conversationId) { setActivePanel(null); (sessionRef.current.messageEdit ? editRef.current : promptRef.current)?.focus({ preventScroll: true }); return; }
    if (target.conversationId) void activateConversation(target.conversationId);
  }
  async function pasteImages(event: ClipboardEvent<HTMLTextAreaElement>) {
    const clipboard = event.clipboardData;
    const files = Array.from(clipboard.files).filter(file => file.type.startsWith('image/'));
    const images = files.length ? files : Array.from(clipboard.items).flatMap(item => {
      const file = item.kind === 'file' && item.type.startsWith('image/') ? item.getAsFile() : null;
      return file ? [file] : [];
    });
    if (!images.length) return;
    event.preventDefault();
    if (!storageReady || mutatingRef.current || clearing || access.current.switching || pastingImage.current) return;
    const sessionId = sessionRef.current.conversationId, token = generation.current;
    const stillCurrent = () => mounted.current && generation.current === token && !mutatingRef.current && !access.current.switching && sessionRef.current.conversationId === sessionId;
    const countError = t`每条消息最多 ${AI_IMAGE_COUNT_LIMIT} 张截图。`;
    if ((sessionRef.current.draftImages?.length ?? 0) + images.length > AI_IMAGE_COUNT_LIMIT) { setImagePasteError(countError); return; }
    pastingImage.current = true; setImagePastePending(true); setImagePasteError('');
    try {
      const prepared = [];
      for (const file of images) {
        prepared.push(await prepareAiClipboardImage(file));
        if (!stillCurrent()) return;
      }
      const current = sessionRef.current;
      const draftImages = [...(current.draftImages ?? []), ...prepared];
      const size = aiImageSize(draftImages);
      if (size > AI_IMAGE_TOTAL_LIMIT) throw new Error(t('截图总大小超出限制，请移除部分截图或裁剪后再粘贴。'));
      const total = current.history.reduce((sum, message) => sum + aiImageSize(message.images), size);
      if (total > AI_CONVERSATION_IMAGE_LIMIT) throw new Error(t('当前对话的截图存储空间已满，请新建对话继续添加。'));
      publish({ ...current, draftImages }, 'now');
    } catch (cause) { if (stillCurrent()) setImagePasteError(errorMessage(cause)); }
    finally {
      pastingImage.current = false;
      if (mounted.current) setImagePastePending(false);
    }
  }
  async function run(event?: FormEvent<HTMLFormElement>, retry = false, editingMessage = false, continuing = false) {
    event?.preventDefault();
    const resuming = retry || continuing;
    if (!(editingMessage ? canResend : resuming ? readyToRun && (continuing ? continueAvailable : retryAvailable && !retrySeconds && (!session.failure || session.failure.recovery === 'retry')) && settings : canRun) || request.current || pastingImage.current || mutatingRef.current || sessionRef.current.status === 'running') return;
    const snapshot = controller.getSnapshot();
    if (access.current.switching || snapshot.busy || ['loading', 'error', 'conflict'].includes(snapshot.status)) return;
    const original = sessionRef.current;
    let previous = original;
    let task: AiChatTask;
    try {
      if (editingMessage) {
        if (!original.messageEdit) return;
        previous = identifyAiConversation(forkAiChatBeforeMessage(original, original.messageEdit.index));
        const message = original.history[original.messageEdit.index];
        previous.inlineReferences = original.messageEdit.inlineReferences ?? reconcileAiInlineReferences(message.content, original.messageEdit.content, message.inlineReferences ?? []);
        previous.inlineReferencesInvalid = original.messageEdit.inlineReferencesInvalid;
        if (previous.selection) {
          const reason = aiTextSelectionError(snapshot.notebook, libraryId, previous.selection);
          if (reason) throw new Error(reason);
        }
      }
      if (continuing) task = continueAiChatTask(previous, settings!.providers, snapshot.notebook);
      else if (retry) task = retryAiChatTask(previous, settings!.providers, snapshot.notebook);
      else {
        const context = resolveAiComposerContext(snapshot.notebook, previous);
        task = beginAiChatTask(previous, provider!, model.trim(), editingMessage ? original.messageEdit!.content : prompt, context.noteIds, snapshot.notebook, { references: context.references, scope: context.scope, guidance: resolveAiGuidance(guidanceState.value, previous.skillIds ?? []) }, !editingMessage && previous.longEdit);
      }
    }
    catch (cause) { setActionError(errorMessage(cause)); return; }
    const next = editingMessage ? { ...task.session, draft: original.draft, draftImages: original.draftImages, longEdit: original.longEdit, selection: original.selection, references: original.references, referenceMode: original.referenceMode, libraryScope: original.libraryScope, inlineReferences: original.inlineReferences, inlineReferencesInvalid: original.inlineReferencesInvalid, activeMaterialIds: original.activeMaterialIds } : task.session;
    if (editingMessage ? !await activateConversation(next, { ...original, messageEdit: undefined }) : !await saveBeforeChanging(next)) return;
    followLatest.current = true; setFollowing(true);
    setActivePanel(null);
    setActionError(''); setImagePasteError(''); setNotice('');
    setLiveDraft(null); draftRef.current = null; lastGenerated.current = null;
    setPreviewSelection(liveFollow.current ? { id: 'live:waiting', location: reviewLocation } : null);
    const abort = new AbortController(); request.current = abort; const token = ++generation.current;
    const accept = () => mounted.current && generation.current === token && !abort.signal.aborted;
    const progress = (value: AiRunProgress) => {
      if (!accept()) return;
      const proposals = [...previous.proposals, ...value.proposals];
      const taskId = value.editTask?.id;
      publish(current => ({ ...current, ...value, sourceIds: [...new Set([...previous.sourceIds, ...value.sourceIds])].slice(0, 1000), proposals,
        ...(taskId && value.editTask?.proposalIds.length ? { sectionReviewGroups: { ...current.sectionReviewGroups, ...Object.fromEntries(value.editTask.proposalIds.map(id => [id, taskId])) } } : {}),
        history: current.history.map((message, index) => index === current.history.length - 1 ? { ...message, content: value.output,
          activity: { tools: [...value.tools], steps: value.steps, proposalIds: value.proposals.map(proposal => proposal.id) } } : message),
      }));
      lastGenerated.current = value.proposals.at(-1) ?? null;
      if (liveFollow.current && !draftRef.current && lastGenerated.current) setPreviewSelection({ id: lastGenerated.current.id, location: reviewLocationRef.current });
    };
    try {
      let taskSnapshot = snapshot;
      if (resuming) {
        const freshSettings = await client.getAiSettings(abort.signal);
        if (!accept()) return;
        setSettings(freshSettings);
        taskSnapshot = controller.getSnapshot();
        if (access.current.switching || taskSnapshot.busy || ['loading', 'error', 'conflict'].includes(taskSnapshot.status)) throw new Error('资料库尚未准备好，请稍后重试。');
        task = continuing ? continueAiChatTask(previous, freshSettings.providers, taskSnapshot.notebook) : retryAiChatTask(previous, freshSettings.providers, taskSnapshot.notebook);
        publish(current => ({ ...current, lastRequest: task.session.lastRequest }));
      }
      const context = createAiToolContext(taskSnapshot.notebook, libraryId, task.noteIds, task.selection, task.materials, task.support);
      const source = client === localAiClient && integration.catalogReady
        ? enabledSimulationSource(integration.catalog, integration.plugins) : undefined;
      const querySimulation = source && localAiClient.localSimulationQuery(source,
        () => loadPluginState(window.localStorage)[source.pluginId] === 'enabled');
      const proposalStates = task.editTask && Object.fromEntries(previous.proposals.map(proposal => [proposal.id, isAiProposalApplied(previous, proposal.id) ? 'applied' : previous.rejectedIds?.includes(proposal.id) ? 'rejected' : 'pending'] as const));
      const existingProposals = task.editTask ? previous.proposals.filter(proposal => task.editTask!.proposalIds.includes(proposal.id)) : resuming ? previous.proposals : [];
      const result = await runAiTask({ context, querySimulation, providerId: task.provider.id, model: task.model, prompt: task.prompt, images: task.images, signal: abort.signal, complete: client.completeAi, history: task.history, memoryInstructions: task.memoryInstructions, inlineReferences: task.inlineReferences, existingProposals, proposalStates, editTask: task.editTask, editTaskContinuing: continuing, checkpoint: task.checkpoint, requestId: task.session.lastRequest!.messageId, proposalLimit: AI_SESSION_PROPOSAL_LIMIT - previous.proposals.length, onProgress: progress,
        onDraft: value => {
          if (!accept()) return;
          draftRef.current = value; setLiveDraft(value);
          if (liveFollow.current) setPreviewSelection({ id: value?.id ?? lastGenerated.current?.id ?? 'live:waiting', location: reviewLocationRef.current });
        } });
      if (!accept()) return;
      progress(result); finishLiveDraft(); publish(current => finishSession(current, result.finishReason === 'complete' ? 'complete' : 'partial'), 'now');
    } catch (cause) {
      if (!accept()) return;
      finishLiveDraft();
      publish(current => finishSession(current, 'error', errorMessage(cause), aiFailure(cause)), 'now');
    } finally { if (generation.current === token) request.current = null; }
  }
  function continueReview(next: AiSession, target: AiProposal) {
    const selected = sessionRef.current.proposals.find(item => item.id === previewSelection?.id);
    const groupKey = (item: AiProposal) => aiEditReviewKey(next.sectionReviewGroups, item) ?? aiProposalTargetKey(item);
    if (!selected || groupKey(selected) !== groupKey(target)) return;
    pauseLiveReview();
    const remaining = next.proposals.filter(item => groupKey(item) === groupKey(target) && !isAiProposalApplied(next, item.id) && !next.rejectedIds?.includes(item.id));
    if (!remaining.length) { closeReview(); return; }
    setPreviewSelection(selection => selection ? { ...selection, id: remaining.find(item => item.id === selection.id)?.id ?? remaining[0].id } : null);
  }
  async function rejectProposal(proposal: AiProposal, restore = false) {
    if (mutatingRef.current || sessionRef.current.status === 'running' || storageError || adjustingIds.includes(proposal.id)) return;
    const reason = unavailableReason(controller.getSnapshot(), access.current.readOnly, access.current.switching);
    if (reason) { setActionError(reason); return; }
    const current = sessionRef.current;
    if (!current.proposals.includes(proposal) || isAiProposalApplied(current, proposal.id)) return;
    if (submitted.has(proposal.id)) {
      const ok = await approveReviewBatches(submissionBatches(current, [proposal.id]), { action: restore ? 'restore' : 'archive' });
      if (ok && restore) selectReview(proposal.id);
      else if (ok && previewSelection && !previewSelection.versions) continueReview(sessionRef.current, proposal);
      return;
    }
    const candidates = current.proposals.filter(item => !submitted.has(item.id) && !isAiProposalApplied(current, item.id) &&
      !!current.rejectedIds?.includes(item.id) === restore);
    let related: AiProposal[];
    try {
      related = withProposalDependencies(candidates, [proposal], !restore);
    } catch (cause) { setActionError(errorMessage(cause)); return; }
    if (related.some(item => adjustingIds.includes(item.id))) return;
    if (related.length > 1) {
      if (!await confirmRelated(restore ? 'restore' : 'reject', related.filter(item => item.id !== proposal.id), related.length)) return;
      if (!mounted.current || mutatingRef.current || sessionRef.current !== current ||
          unavailableReason(controller.getSnapshot(), access.current.readOnly, access.current.switching)) return;
    }
    const ids = new Set(related.map(item => item.id));
    const next: AiSession = { ...current, rejectedIds: restore ? (current.rejectedIds ?? []).filter(id => !ids.has(id)) : [...new Set([...(current.rejectedIds ?? []), ...ids])] };
    if (!await saveBeforeChanging(next)) return;
    setActionError(''); setNotice('');
    if (restore) selectReview(proposal.id);
    else if (previewSelection) continueReview(next, proposal);
  }
  async function reviseProposal(proposal: AiProposal, adjustment: AiProposalAdjustment): Promise<boolean> {
    if (mutatingRef.current || sessionRef.current.status === 'running' || storageError) return false;
    const snapshot = controller.getSnapshot();
    const reason = unavailableReason(snapshot, access.current.readOnly, access.current.switching);
    if (reason) throw new Error(reason);
    const current = sessionRef.current;
    if (!current.proposals.includes(proposal) || isAiProposalApplied(current, proposal.id) || current.rejectedIds?.includes(proposal.id)) return false;
    const external = submitted.has(proposal.id);
    const source = external && proposal.before && 'blocks' in proposal.before
      ? { ...snapshot.notebook, notes: snapshot.notebook.notes.map(note => note.id === proposal.targetId ? proposal.before as typeof note : note) }
      : snapshot.notebook;
    const pending = current.proposals.filter(item => submitted.has(item.id) === external && !isAiProposalApplied(current, item.id) && !current.rejectedIds?.includes(item.id));
    const dependencies = withProposalDependencies(pending, [proposal]).filter(item => item.id !== proposal.id);
    const base = dependencies.length ? applyAiProposalGroup(source, dependencies, libraryId, current.changes).state : source;
    // The adjustment form replays against the captured note. Temporarily include its
    // same-note prerequisites, then keep the original baseline for actual approval.
    const materialized = proposal.kind === 'native' && proposal.target === 'note' &&
      dependencies.some(item => item.targetId === proposal.targetId)
      ? base.notes.find(note => note.id === proposal.targetId) : undefined;
    const editable = materialized && proposal.kind === 'native' ? { ...proposal, before: materialized } : proposal;
    const revised = reviseAiProposal(base, editable, adjustment, libraryId, current.changes);
    const adjusted = materialized && revised.kind === 'native' && proposal.kind === 'native'
      ? { ...revised, before: proposal.before } : revised;
    const next: AiSession = { ...current, proposals: current.proposals.map(item => item.id === proposal.id ? adjusted : item) };
    if (external && proposal.kind === 'native' && adjusted.kind === 'native') {
      next.externalReview = recordExternalAdjustment(current, proposal, adjusted, snapshot.revision);
    }
    if (!await saveBeforeChanging(next)) return false;
    setActionError(''); setNotice('');
    return true;
  }
  async function changeProposal(proposal: AiProposal, undo = false, group?: AiProposal[], keepReview = false) {
    if (mutatingRef.current || sessionRef.current.status === 'running') return;
    if (!undo && (group ?? [proposal]).some(item => adjustingIds.includes(item.id))) return;
    const original = sessionRef.current;
    if (!original.proposals.includes(proposal)) return;
    if (submitted.has(proposal.id)) {
      const ids = (group ?? [proposal]).map(item => item.id);
      if (!ids.every(id => submitted.has(id))) return;
      const ok = await approveReviewBatches(submissionBatches(original, ids), { action: undo ? 'undo' : 'apply' });
      if (ok && !previewSelection?.versions) {
        if (keepReview || undo && previewSelection) continueReview(sessionRef.current, proposal);
        else if (!undo) closeReview();
      }
      return;
    }
    const { readOnly: currentReadOnly, switching } = access.current;
    const reason = unavailableReason(controller.getSnapshot(), currentReadOnly, switching);
    if (reason) { setActionError(reason); return; }
    if (storageError) return;
    const token = generation.current;
    mutatingRef.current = true; setMutating(true); setActionError(''); setNotice('');
    try {
      if (!undo) {
        const requested = group ?? [proposal];
        const available = original.proposals.filter(item => !submitted.has(item.id) && !isAiProposalApplied(original, item.id) && !original.rejectedIds?.includes(item.id));
        const expanded = withProposalDependencies(available, requested);
        if (expanded.some(item => adjustingIds.includes(item.id))) return;
        const additional = expanded.filter(item => !requested.includes(item));
        if (additional.length && !await confirmRelated('apply', additional, expanded.length)) return;
        if (!mounted.current || generation.current !== token || sessionRef.current !== original) return;
        group = expanded;
      }
      await controller.flush();
      if (!mounted.current || token !== generation.current) return;
      const snapshot = controller.getSnapshot();
      const unavailable = unavailableReason(snapshot, access.current.readOnly, access.current.switching);
      if (unavailable) throw new Error(unavailable);
      const current = sessionRef.current;
      let nextState;
      let nextSession: AiSession;
      let createdNoteId: string | undefined;
      if (undo) {
        const change = current.changes.find(item => item.proposalId === proposal.id);
        if (!change || !latestChange(current.changes, change)) throw new Error('请先撤回此目标的最后一项修改。');
        nextState = undoAiChange(snapshot.notebook, change, libraryId);
        nextSession = { ...current, changes: current.changes.filter(item => item.proposalId !== proposal.id),
          proposals: current.proposals.map(item => item.id === proposal.id ? { ...item, before: structuredClone(change.before) } as AiProposal : item) };
      } else {
        if (isAiProposalApplied(current, proposal.id)) return;
        const pending = (group ?? [proposal]).filter(item => !isAiProposalApplied(current, item.id) && !current.rejectedIds?.includes(item.id));
        if (!pending.length) return;
        const appliedIds = [...new Set([...current.appliedIds, ...pending.map(item => item.id)])];
        if (appliedIds.length > AI_SESSION_PROPOSAL_LIMIT) throw new Error('本会话建议已达到上限，请新建会话后继续。');
        if (pending.some(item => !current.proposals.includes(item))) throw new Error('AI 建议目标无效。');
        const result = applyAiProposalGroup(snapshot.notebook, pending, libraryId, current.changes);
        createdNoteId = pending.find(item => item.kind === 'create')?.targetId;
        nextState = createdNoteId ? openLibraryNote(result.state, createdNoteId) : result.state;
        nextSession = { ...current, changes: [...current.changes, ...result.changes], appliedIds,
          mergedIds: [...(current.mergedIds ?? []), ...result.mergedIds] };
      }
      const pending = nextSession.proposals.filter(item => !submitted.has(item.id) && !isAiProposalApplied(nextSession, item.id) && !nextSession.rejectedIds?.includes(item.id));
      const rebased = new Map(rebaseAiReviewProposals(snapshot.notebook, nextState, pending, libraryId, current.changes).map(item => [item.id, item]));
      nextSession = { ...nextSession, proposals: nextSession.proposals.map(item => rebased.get(item.id) ?? item) };
      // Record approval before changing the notebook, including when its durable save later fails.
      nextSession = touchAiConversation(nextSession);
      if (!await persist(nextSession)) return;
      if (!mounted.current || generation.current !== token || controller.getSnapshot().notebook !== snapshot.notebook) {
        await persist(current);
        if (mounted.current) setActionError('笔记在保存建议时已变化，请重新核对后再试。');
        return;
      }
      publish(nextSession, 'none'); controller.setState(nextState);
      if (!createdNoteId && (keepReview || undo && previewSelection)) continueReview(nextSession, proposal);
      else if (!undo) closeReview();
      await controller.flush();
      const saved = controller.getSnapshot();
      if (saved.cacheError) throw new Error(saved.cacheError);
      if (saved.status === 'error' || saved.status === 'conflict') throw new Error(saved.error || '请先处理资料库的保存错误或冲突。');
      if (mounted.current && generation.current === token) setNotice(undo ? '此项修改已撤回并保存。' : '建议已应用并保存。');
    } catch (cause) {
      if (mounted.current && generation.current === token) setActionError(errorMessage(cause));
    } finally { mutatingRef.current = false; if (mounted.current) setMutating(false); }
  }
  async function openReviewBatch(id: string, proposalId?: string) {
    if (mutatingRef.current || adjustingIds.length || clearing) return;
    if (id !== sessionRef.current.conversationId && !await activateConversation(id)) return;
    setActivePanel(null); setActionError('');
    if (proposalId && reviewHost && sessionRef.current.proposals.some(item => item.id === proposalId))
      selectReview(proposalId);
  }
  function selectVersions(id: string) {
    pauseLiveReview();
    setActivePanel(null); setActionError(''); setConversationError(''); setNotice('');
    setPreviewSelection({ id, location: reviewLocationRef.current, versions: true });
  }
  async function openVersions(id: string, proposalId?: string) {
    if (!reviewHost || mutatingRef.current || adjustingIds.length || clearing) return;
    if (id !== sessionRef.current.conversationId && !await activateConversation(id)) return;
    const proposals = externalSubmission(sessionRef.current)?.proposals;
    const item = proposals?.find(item => item.id === proposalId) ?? proposals?.[0];
    if (item) selectVersions(item.id);
  }
  async function approveReviewBatches(batches: ReviewBatch[], decision: ReviewDecision = { action: 'apply' }) {
    const store = conversationStore.current, current = sessionRef.current, token = generation.current;
    if (!store?.reviews || mutatingRef.current || !batches.length || current.status === 'running' ||
        adjustingIds.length || clearing || storageError || materialImporting || imagePastePending) return false;
    const metadataOnly = decision.action === 'archive' || decision.action === 'restore';
    const fromHistory = activePanel === 'history';
    const expected = decision.action === 'resolve' || decision.resolveUndo ? library.notebook : undefined;
    const checkAccess = () => {
      const snapshot = controller.getSnapshot();
      const reason = unavailableReason(snapshot, access.current.readOnly, access.current.switching);
      if (reason) throw new Error(reason);
      if (!mounted.current || token !== generation.current || store !== conversationStore.current || sessionRef.current !== current)
        throw new Error('待审建议已变化，请重新打开对话历史后再试。');
      return snapshot;
    };
    mutatingRef.current = true; setMutating(true); setApplyingReviews(true);
    setConversationError(''); setHistoryConflict(undefined); setNotice(''); setActionError('');
    if (writeTimer.current !== null) clearTimeout(writeTimer.current);
    writeTimer.current = null;
    try {
      const selection = reviewSelection(batches);
      checkAccess();
      if (savedSnapshot.current !== current && !await persist(current)) return false;
      if (!metadataOnly) {
        await controller.flush();
        await controller.loadNotes();
      }
      checkAccess();
      const originals = await store.reviews.read(selection);
      if (decision.action === 'apply' || decision.action === 'archive' || decision.action === 'restore') {
        const additional: AiProposal[] = [];
        for (const { session: snapshot } of originals) {
          const request = selection.find(item => item.conversationId === snapshot.conversationId);
          if (!request) continue;
          const available = (externalSubmission(snapshot)?.proposals ?? []).filter(item =>
            !isAiProposalApplied(snapshot, item.id) && !!snapshot.rejectedIds?.includes(item.id) === (decision.action === 'restore'));
          const selected = available.filter(item => request.ids.includes(item.id));
          if (selected.length !== request.ids.length) continue; // Keep the original request for version checks.
          const expanded = withProposalDependencies(available, selected, decision.action === 'archive');
          additional.push(...expanded.filter(item => !request.ids.includes(item.id)));
          request.ids = expanded.map(item => item.id);
        }
        const total = selection.reduce((sum, item) => sum + item.ids.length, 0);
        if (additional.length && !await confirmRelated(decision.action, additional, total)) return false;
      }
      const snapshot = checkAccess();
      if (expected && expected !== snapshot.notebook) throw new Error('笔记在保存建议时已变化，请重新核对后再试。');
      const { notebook, updates, sameCount } = planExternalApprovals(snapshot.notebook, libraryId, selection, originals,
        { ...decision, baseRevision: snapshot.revision });
      const reviews = store.reviews;
      const { revisions } = notebook === snapshot.notebook ? await reviews.save(updates)
        : await controller.commitReviewedChanges(snapshot.notebook, notebook, write => reviews.save(updates, write));
      const active = updates.find(item => item.session.conversationId === current.conversationId);
      if (active) {
        savedSnapshot.current = active.session;
        publish(active.session, 'none');
        if (fromHistory && !previewSelection?.versions) setPreviewSelection(null);
        pauseLiveReview();
      }
      const summaries = new Map(updates.map(({ session }, i) => [session.conversationId, {
        review: summarizeExternalReview(session), reviewRevision: revisions[i],
      }]));
      setSavedConversations(list => list?.map(item => ({ ...item, ...summaries.get(item.conversationId) })) ?? null);
      if (notebook !== snapshot.notebook) {
        const saved = controller.getSnapshot();
        if (saved.cacheError) throw new Error(saved.cacheError);
        if (saved.status === 'error' || saved.status === 'conflict') throw new Error(saved.error || '请先处理资料库的保存错误或冲突。');
      }
      if (mounted.current && generation.current === token) {
        const count = selection.reduce((sum, item) => sum + item.ids.length, 0);
        setNotice(decision.action === 'archive' ? t`已移出待审 ${count} 项，可从版本记录恢复。`
          : decision.action === 'restore' ? t`已恢复待审 ${count} 项。`
          : decision.action === 'undo' ? count === 1 ? t('此项修改已撤回并保存。') : t`已撤回并保存 ${count} 项修改。`
          : sameCount ? t`已保存 ${count - sameCount} 项，另有 ${sameCount} 项与当前内容一致。`
          : !fromHistory && count === 1 ? t('建议已应用并保存。') : t`已同意并保存 ${count} 项修改。`);
      }
      return true;
    } catch (cause) {
      if (mounted.current && generation.current === token) {
        if (cause instanceof ReviewConflict) {
          if (fromHistory) setHistoryConflict(cause);
          else if (!previewSelection?.versions && reviewHost) selectVersions(cause.batch.proposalId);
          else setActionError(cause.message);
        } else {
          const message = errorMessage(cause);
          if (fromHistory) setConversationError(message);
          setActionError(message);
        }
      }
      return false;
    } finally {
      mutatingRef.current = false;
      if (mounted.current) { setMutating(false); setApplyingReviews(false); }
    }
  }
  function openSource(noteId: string) {
    const snapshot = controller.getSnapshot();
    if (!sessionRef.current.sourceIds.includes(noteId) || !snapshot.notebook.notes.some(note => note.id === noteId) || snapshot.busy || snapshot.status === 'loading' || access.current.switching || mutatingRef.current) return;
    setPreviewSelection(null); pauseLiveReview();
    controller.setState({ ...openLibraryNote(snapshot.notebook, noteId, false), open: true });
  }
  function closeReview() {
    pauseLiveReview();
    setPreviewSelection(null);
    requestAnimationFrame(() => {
      const target = sessionRef.current.messageEdit ? editRef.current : previewTrigger.current?.isConnected ? previewTrigger.current : promptRef.current;
      if (mounted.current && target && target.getClientRects().length) target.focus({ preventScroll: true });
    });
  }
  function pauseLiveReview() { liveFollow.current = false; setLiveFollowing(false); }
  function finishLiveDraft() {
    draftRef.current = null; setLiveDraft(null);
    if (liveFollow.current) setPreviewSelection(lastGenerated.current ? { id: lastGenerated.current.id, location: reviewLocationRef.current } : null);
    // Keep the final review mounted; subsequent explicit selections are manual.
    pauseLiveReview();
  }
  function selectReview(id: string) { pauseLiveReview(); setPreviewSelection({ id, location: reviewLocation, focus: ++reviewFocus.current }); }
  function toggleLiveReview() {
    if (liveFollow.current) {
      if (running) closeReview();
      else pauseLiveReview();
      return;
    }
    liveFollow.current = true; setLiveFollowing(true);
    if (running) setPreviewSelection({ id: draftRef.current?.id ?? lastGenerated.current?.id ?? 'live:waiting', location: reviewLocation });
  }
  const submission = historyReviewsEnabled ? externalSubmission(session) : undefined;
  const submitted = new Set(submission?.proposals.map(item => item.id));
  const pendingProposals = session.proposals.filter(proposal => !isAiProposalApplied(session, proposal.id) && !session.rejectedIds?.includes(proposal.id));
  const previewProposal = liveDraft?.id === previewId ? liveDraft : pendingProposals.find(proposal => proposal.id === previewId);
  const externalPreview = !!previewProposal && submitted.has(previewProposal.id);
  const versions = previewSelection?.versions && submission?.proposals.find(item => item.id === previewId);
  const showReview = !versions && !!previewSelection && (!!previewProposal || running && previewId === 'live:waiting');
  const lastMessage = session.history.at(-1);
  const showOutput = !!session.output && !(lastMessage?.role === 'assistant' && lastMessage.content === session.output) || lastMessage?.role !== 'assistant' && !!session.tools.length;
  const messages = showOutput ? [...session.history, { role: 'assistant' as const, content: session.output, providerName: session.providerName, model: session.model }] : session.history;
  const lastAssistant = messages.findLastIndex(message => message.role === 'assistant');
  const historyStart = Math.max(0, Math.min(session.messageEdit?.index ?? Infinity, messages.length - (visibleHistory.id === session.conversationId ? visibleHistory.count : 40)));
  function loadOlderMessages() {
    const history = historyRef.current;
    if (history) olderScroll.current = { top: history.scrollTop, height: history.scrollHeight };
    followLatest.current = false; setFollowing(false);
    setVisibleHistory(current => ({ id: session.conversationId, count: (current.id === session.conversationId ? current.count : 40) + 40 }));
  }
  function stepLabel(step: AiExecutionStep) {
    return [toolLabel(step.tool), step.title ? `《${step.title}》` : '', step.status === 'reused' ? t('复用已有结果') : step.status === 'error' ? localizeError(step.detail ?? '') : step.status === 'interrupted' ? t('已中断') : ''].filter(Boolean).join(' · ');
  }
  function currentProgressLabel() {
    const step = session.steps?.at(-1);
    if (session.phase === 'tool' && step) return stepLabel(step);
    if (session.phase === 'responding') return t('正在整理回复…');
    return t('正在分析任务…');
  }
  const assignedProposals = new Set(session.history.flatMap(message => message.activity?.proposalIds ?? []));
  const earlierProposals = session.proposals.filter(proposal => !assignedProposals.has(proposal.id));
  const conversationTitle = aiConversationTitle(session) || t('AI 对话');
  const sourceNotes = session.sourceIds.flatMap(id => {
    const note = library.notebook.notes.find(item => item.id === id);
    return note ? [note] : [];
  });

  async function copyText(text: string, id: string) {
    const conversation = sessionRef.current.conversationId;
    try {
      await navigator.clipboard.writeText(text);
      if (!mounted.current || sessionRef.current.conversationId !== conversation) return;
      setCopied(id); setActionError('');
    } catch {
      if (mounted.current && sessionRef.current.conversationId === conversation) {
        setCopied(''); setActionError('复制失败，请允许浏览器访问剪贴板后重试。');
      }
    }
  }
  function quickPrompt(task: string, target?: AiObjectReference) {
    const draft = sessionRef.current.draft ?? '';
    const next = draft.trim() ? `${draft}\n\n${task}` : task;
    if (next.length > 12000) { setActionError('任务要求过长，请精简后再添加快捷提问。'); return; }
    if (target && !sessionRef.current.selection) {
      const references = sessionRef.current.references ?? [];
      if (!references.some(item => item.kind === target.kind && item.id === target.id)) {
        try { combineAiReferences(references, (sessionRef.current.inlineReferences ?? []).map(item => item.reference), [target]); }
        catch (cause) { setActionError(errorMessage(cause)); return; }
        publish(current => ({ ...current, references: [...references, target], referenceMode: 'explicit' }));
      }
    }
    setPrompt(next); setActivePanel(null); setActionError('');
    if (!sessionRef.current.selection) publish(current => ({ ...current, libraryScope: undefined, referenceMode: 'explicit' }));
    promptRef.current?.focus({ preventScroll: true });
  }
  function saveGuidance(value: AiLibraryGuidance) {
    if (guidanceState.error) throw new Error(guidanceState.error);
    writeAiLibraryGuidance(value, localStorage);
    setGuidanceState({ value: structuredClone(value), error: '' });
    const available = new Set(value.skills.filter(item => item.enabled).map(item => item.id));
    publish(current => ({ ...current, skillIds: current.skillIds?.filter(id => available.has(id)) }), 'now');
  }
  function pinReference(reference: AiObjectReference) {
    const current = sessionRef.current;
    const exists = (current.references ?? []).some(item => item.kind === reference.kind && item.id === reference.id);
    try { combineAiReferences(current.references ?? [], (current.inlineReferences ?? []).map(item => item.reference), [reference]); }
    catch (cause) { setActionError(errorMessage(cause)); return; }
    if (current.selection && reference.kind === 'note' && reference.id !== current.selection.noteId) { setActionError('当前任务限定在选区，请先移除其他笔记引用，或取消选区后发送。'); return; }
    const next = { ...current, references: exists ? current.references : [...(current.references ?? []), { kind: reference.kind, id: reference.id }], referenceMode: 'explicit' as const };
    commitContextAction(next);
  }
  function commitContextAction(next: AiSession, consumeMention = true) {
    const draft = next.draft ?? '', range = consumeMention ? mentionRange.current : null;
    let caret: number | null = null;
    if (range && /^@[^\s@]*$/.test(draft.slice(range.start, range.end))) {
      const text = draft.slice(0, range.start) + draft.slice(range.end);
      next = { ...next, draft: text, inlineReferences: reconcileAiInlineReferences(draft, text, next.inlineReferences ?? [], { ...range, inputType: 'deleteContent' }) };
      caret = range.start;
    }
    pendingReferenceCaret.current = caret;
    publish(next, 'now'); mentionRange.current = null; setActivePanel(null); setActionError('');
  }
  function changeLibraryScope(enabled: boolean, consumeMention = true) {
    const current = sessionRef.current;
    if (enabled && current.selection) { setActionError('当前任务限定在选区，请先移除其他笔记引用，或取消选区后发送。'); return; }
    commitContextAction({ ...current, libraryScope: enabled || undefined, referenceMode: 'explicit' }, consumeMention);
  }
  function addReference(reference: AiObjectReference) {
    const current = sessionRef.current, item = resolveAiReference(library.notebook, reference);
    if (!item) return;
    try {
      const edit = current.messageEdit;
      const text = edit?.content ?? current.draft ?? '';
      const range = mentionRange.current ?? { start: text.length, end: text.length };
      const result = insertAiInlineReference(text, (edit ? edit.inlineReferences : current.inlineReferences) ?? [], item, range.start, range.end);
      const fixed = edit ? aiMessageContextForEdit(current, edit.index).references : current.references ?? [];
      const references = combineAiReferences(fixed, result.references.map(value => value.reference));
      const selection = edit ? current.history[edit.index].selection : current.selection;
      if (selection && aiReferencedNoteIds(references).some(id => id !== selection.noteId)) throw new Error('当前任务限定在选区，请先移除其他笔记引用，或取消选区后发送。');
      if (edit) {
        pendingMessageReferenceCaret.current = result.caret;
        publish({ ...current, messageEdit: { ...edit, content: result.text, inlineReferences: result.references } }, 'now');
      } else {
        pendingReferenceCaret.current = result.caret;
        publish({ ...current, draft: result.text, inlineReferences: result.references, referenceMode: current.referenceMode ?? 'auto' }, 'now');
      }
      mentionRange.current = null; setActivePanel(null); setActionError('');
    } catch (cause) { setActionError(errorMessage(cause)); }
  }
  function referencePickerOpen(open: boolean, input: HTMLTextAreaElement | null) {
    if (open && activePanel !== 'references') {
      mentionRange.current = input ? { start: input.selectionStart, end: input.selectionEnd } : null;
      setMentionQuery('');
    }
    setActivePanel(panel => open ? 'references' : panel === 'references' ? null : panel);
  }
  function changePrompt(input: HTMLTextAreaElement) {
    const pending = promptInputEdit.current; promptInputEdit.current = null;
    setPrompt(input.value, pending?.before === (sessionRef.current.draft ?? '') ? pending.range : undefined);
    if (!sessionRef.current.messageEdit) openTypedReference(input, sessionRef.current.inlineReferences);
  }
  function openTypedReference(input: HTMLTextAreaElement, references?: AiInlineReference[]) {
    if (composing.current) return;
    const end = input.selectionStart, match = /(?:^|[^a-zA-Z0-9_])@([^\s@]*)$/.exec(input.value.slice(0, end));
    if (match) {
      const start = end - match[1].length - 1;
      if (references?.some(item => item.start === start && item.end <= end)) return;
      mentionRange.current = { start, end };
      setMentionQuery(match[1]); setActivePanel('references');
    }
  }
  function changeMessage(input: HTMLTextAreaElement) {
    const content = input.value;
    const pending = messageInputEdit.current; messageInputEdit.current = null;
    publish(current => {
      const edit = current.messageEdit;
      if (!edit) return current;
      const original = current.history[edit.index];
      const refs = edit.inlineReferences ?? reconcileAiInlineReferences(original.content, edit.content, original.inlineReferences ?? []);
      return { ...current, messageEdit: { ...edit, content, inlineReferences: reconcileAiInlineReferences(edit.content, content, refs, pending?.before === edit.content ? pending.range : undefined) } };
    });
    openTypedReference(input, sessionRef.current.messageEdit?.inlineReferences);
  }
  function openObject(reference: AiObjectReference) {
    if (!resolveAiReference(controller.getSnapshot().notebook, reference)) return;
    const row = aiBlockReferenceAddress(reference);
    if (row) { openReplyNote(row.noteId, row.blockId); return; }
    if (reference.kind === 'note') openReplyNote(reference.id);
    else { closeReview(); onOpenReference?.(reference); }
  }
  function renderUserText(message: AiSession['history'][number]) {
    const parts: ReactNode[] = []; let at = 0;
    for (const inline of message.inlineReferences ?? []) {
      const item = resolveAiReference(library.notebook, inline.reference);
      parts.push(message.content.slice(at, inline.start), inline.reference.kind === 'block'
        ? <AiRowReference key={inline.start} inline={inline} onOpen={openReplyNote} suspended={panelHidden || settingsOpen} />
        : <button key={inline.start} type="button" className="mewiki-ai-inline-reference" disabled={!item} title={item?.detail ?? t('引用对象不可用')} onClick={() => openObject(inline.reference)}>{inline.text}</button>);
      at = inline.end;
    }
    parts.push(message.content.slice(at));
    return <div className="mewiki-ai-text-output">{parts}</div>;
  }
  function removeDraftRow(inline: AiInlineReference, editing = false) {
    const current = sessionRef.current, edit = current.messageEdit;
    if (editing && !edit) return;
    const before = editing ? edit!.content : current.draft ?? '';
    if (before.slice(inline.start, inline.end) !== inline.text) return;
    const after = before.slice(0, inline.start) + before.slice(inline.end);
    const range = { start: inline.start, end: inline.end, inputType: 'deleteContent' };
    if (editing && edit) publish({ ...current, messageEdit: { ...edit, content: after, inlineReferences: reconcileAiInlineReferences(before, after, edit.inlineReferences ?? [], range) } });
    else { pendingReferenceCaret.current = inline.start; setPrompt(after, range); }
    if (editing) requestAnimationFrame(() => { editRef.current?.focus({ preventScroll: true }); editRef.current?.setSelectionRange(inline.start, inline.start); });
  }
  const blockReference = session.selection?.kind === 'block';
  const contextualPrompts = quickAiPrompts(library.notebook, currentReference);
  const quickPrompts = blockReference ? [
    { label: t('解释本行内容'), task: t('请解释引用的本行内容、依据和适用条件，不修改笔记。') },
    { label: t('检查本行内容'), task: t('请检查引用的本行内容中的表达、错误和歧义，只对本行提出局部修改建议。') },
    { label: t('精简本行内容'), task: t('请精简引用的本行内容，保留关键信息和原有格式，只提出局部修改建议。') },
  ] : session.selection ? [
    { label: t('解释选中文字'), task: t('请解释选中文字的含义、依据和适用条件，不修改笔记。') },
    { label: t('润色选中文字'), task: t('请润色选中文字，保持原意与专业术语，只提出局部修改建议。') },
    { label: t('精简选中文字'), task: t('请精简选中文字，保留关键信息和原有格式，只提出局部修改建议。') },
  ] : contextualPrompts.length ? contextualPrompts : currentReference?.kind === 'note' ? [
    { label: t('总结当前笔记'), task: t('请总结当前笔记的核心观点、依据和待解决问题，不修改笔记。') },
    { label: t('检查表达'), task: t('请检查当前笔记中的表达、错别字和歧义，只对需要调整的原文提出修改建议。') },
    { label: t('梳理结构'), task: t('请分析当前笔记的结构，指出重复内容、逻辑缺口和可改进之处，先给出建议。') },
  ] : [{ label: t('了解觅维功能'), task: t('请介绍觅维的主要功能模块、常见别称和可通过 AI 完成的操作。') }];

  function renderProposals(proposals: AiProposal[], earlier = false) {
    const targets = new Set(proposals.map(proposal => `${proposal.kind === 'native' ? proposal.target : proposal.kind === 'term' ? 'term' : 'note'}:${proposal.targetId}`)).size;
    return !!proposals.length && <section className="mewiki-ai-proposals" aria-label={earlier ? t('历史建议') : t('待审阅建议')}>
      <details className="mewiki-ai-proposal-card">
      <summary aria-description={t`${targets} 个目标`}><ChevronDown size={13} aria-hidden="true" /><GitCompareArrows size={14} aria-hidden="true" /><span>{earlier ? t('历史建议') : t('修改预览')}</span><span className="mewiki-ai-proposal-count" title={t`${targets} 个目标`}>{t`${proposals.length} 项修改`}</span></summary>
      {proposals.map(proposal => {
        const applied = isAiProposalApplied(session, proposal.id);
        const undone = !applied && session.appliedIds.includes(proposal.id);
        const rejected = session.rejectedIds?.includes(proposal.id);
        const decidingDisabled = running || mutating || !!blockedReason || !!storageError || adjustingIds.includes(proposal.id);
        const change = session.changes.find(item => item.proposalId === proposal.id);
        const external = submitted.has(proposal.id);
        const last = !!change && (external || latestChange(session.changes, change));
        const merged = session.mergedIds?.includes(proposal.id);
        const chapter = session.sectionReviewGroups?.[proposal.id] ? aiSectionReview(proposal) : undefined;
        return <article key={proposal.id} className="mewiki-ai-proposal" data-status={rejected ? 'rejected' : applied ? 'applied' : undone ? 'undone' : 'pending'}>
          <header><FileText size={13} aria-hidden="true" /><strong title={`${proposal.title} · ${proposalLabel(proposal)}`}>{proposal.title}</strong></header>
          {chapter && <span className="mewiki-ai-proposal-chapter" title={chapter.title || t('开头正文')}>{chapter.title || t('开头正文')}</span>}
          <div className="mewiki-ai-proposal-actions">
            {external && <button type="button" data-ui="icon-action" aria-label={t('版本记录')} title={t('版本记录')}
              disabled={mutating || !reviewHost || !!adjustingIds.length} onClick={() => selectVersions(proposal.id)}><GitBranch size={14} /></button>}
            {rejected ? <><span>{external ? t('已移出待审') : t('已拒绝')}</span><button type="button" data-ui="icon-action" aria-label={t('恢复此建议')} title={t('恢复此建议')} disabled={decidingDisabled} onClick={() => rejectProposal(proposal, true)}><Undo2 size={14} /></button></> : !applied ? <>{undone && <span className="mewiki-ai-undone"><Undo2 size={13} />{t('已撤回')}</span>}<button type="button" data-ui="icon-action" aria-label={t('查看修改')} title={t('查看修改')} disabled={mutating || !reviewHost} aria-pressed={previewId === proposal.id} onClick={event => { previewTrigger.current = event.currentTarget; setActionError(''); selectReview(proposal.id); }}><GitCompareArrows size={14} /></button><button type="button" data-ui="icon-action" aria-label={undone ? t('再次应用') : t('应用建议')} title={undone ? t('再次应用') : t('应用建议')} disabled={decidingDisabled} onClick={() => void changeProposal(proposal)}>{undone ? <RotateCcw size={14} /> : <Check size={14} />}</button><button type="button" data-ui="icon-action" aria-label={t('拒绝此修改')} title={t('拒绝此修改')} disabled={decidingDisabled} onClick={() => rejectProposal(proposal)}><X size={14} /></button></>
            : change ? <><span className="mewiki-ai-applied"><Check size={13} />{t('已应用')}</span><button type="button" data-ui="icon-action" aria-label={t('撤回此修改')} disabled={!last || running || mutating || !!blockedReason || !!storageError} title={!last ? t('请先撤回此目标的最后一项修改。') : t('撤回此修改')} onClick={() => void changeProposal(proposal, true)}><Undo2 size={14} /></button></>
              : <span className={merged ? 'mewiki-ai-applied' : 'mewiki-ai-undone'}>{merged ? <Check size={13} /> : <Undo2 size={13} />}{merged ? external ? t('已一致') : t('已合并') : t('已撤回')}</span>}</div>
        </article>;
      })}
      </details>
    </section>;
  }

  function openReplyNote(noteId: string, blockId?: string, source?: HTMLElement, atom?: ResearchNoteAtomAddress) {
    const snapshot = controller.getSnapshot();
    if (!snapshot.notebook.notes.some(note => note.id === noteId) || snapshot.busy || snapshot.status === 'loading' || access.current.switching || mutatingRef.current) return;
    setPreviewSelection(null); pauseLiveReview();
    onOpenNote(noteId, blockId, source, atom);
  }

  return <ResearchNoteLinkContext.Provider value={{ notes: library.notebook.notes, symbols: library.notebook.symbols, terms: library.notebook.terms ?? [], state: library.notebook, sourceNoteId: library.notebook.activeNoteId, openNote: openReplyNote, openProductModule: id => openObject({ kind: 'module', id }) }}><section ref={popoverRoot} aria-label={t('AI 对话')} className="mewiki-ai-workspace" onKeyDown={event => {
    if (activePanel && event.key === 'Escape' && !event.nativeEvent.isComposing && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); closePopover(); }
  }}>
    {(activePanel === 'memory' || activePanel === 'skills') && <div className="mewiki-ai-popover-backdrop" aria-hidden="true" onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }} onClick={closePopover} />}
    {!!sourceNotes.length && <div className="mewiki-ai-sources" role="group" aria-label={t('参考来源')}><div>{sourceNotes.map(note =>
      <button key={note.id} type="button" title={note.title || t('未命名笔记')} disabled={mutating || library.busy || workspace.switching || library.status === 'loading'} onClick={() => openSource(note.id)}><FileText size={13} /><span>{note.title || t('未命名笔记')}</span><ArrowUpRight size={12} /></button>,
    )}</div></div>}
    <div className="mewiki-ai-history-shell">
      <div ref={historyRef} className="mewiki-ai-history" role="region" aria-label={t('会话记录')} tabIndex={0} onScroll={event => {
        const history = event.currentTarget;
        if (!history.clientHeight) return;
        const nearBottom = history.scrollHeight - history.clientHeight - history.scrollTop < 48;
        followLatest.current = nearBottom; setFollowing(nearBottom);
      }}>
      <div ref={historyContentRef} className="mewiki-ai-history-content">
      <section className="mewiki-ai-conversation">
        {!session.history.length && !session.output && !session.proposals.length && <div className="mewiki-ai-welcome"><AiMascot size={80} /><h3>{t('开始一段笔记对话')}</h3></div>}
        <div className="mewiki-ai-messages" key={session.conversationId}>
          {renderProposals(earlierProposals, true)}
          {historyStart > 0 && <button type="button" className="mewiki-ai-load-history" onClick={loadOlderMessages}>{t('加载更早的消息')}</button>}
          {messages.slice(historyStart).map((message, visibleIndex) => {
            const index = historyStart + visibleIndex;
            const tools = message.role === 'assistant' ? message.activity?.tools ?? (index === lastAssistant ? session.tools : []) : [];
            const steps = message.role === 'assistant' ? message.activity?.steps ?? (index === lastAssistant ? session.steps : undefined) : undefined;
            const copyId = `message:${message.id ?? index}`;
            return <article key={message.id ?? index} className="mewiki-ai-message" data-role={message.role} aria-label={message.role === 'user' ? t('你') : t('觅维')}>
              {message.role === 'assistant' && <header className="mewiki-ai-assistant-header">
                <span className="mewiki-ai-avatar" aria-hidden="true"><AiMascot size={32} /></span>
                <strong className="mewiki-ai-assistant-name" title={[message.providerName, message.model].filter(Boolean).join(' · ')}>{t('觅维')}</strong>
              </header>}
              {!!tools.length && <details className="mewiki-ai-tool-progress"><summary>{t`工具进度（${tools.length}）`}</summary><ol>{steps?.length ? steps.map((step, stepIndex) => <li key={stepIndex} data-status={step.status} title={step.outputCharacters !== undefined ? t`工具返回 ${step.outputCharacters} 字符` : undefined}>{step.noteId && library.notebook.notes.some(note => note.id === step.noteId) ? <button type="button" onClick={event => openReplyNote(step.noteId!, step.blockId, event.currentTarget)}>{stepLabel(step)}<ArrowUpRight size={11} /></button> : stepLabel(step)}</li>) : tools.map((tool, toolIndex) => <li key={toolIndex}>{toolLabel(tool)}</li>)}</ol></details>}
              <div className={message.role === 'user' ? 'mewiki-ai-user-bubble' : undefined}>
              {(message.libraryScope || !!message.references?.some(reference => !message.inlineReferences?.some(item => item.reference.kind === reference.kind && item.reference.id === reference.id))) && <div className="mewiki-ai-message-references" aria-label={t('消息引用对象')}>{message.libraryScope && <span title={t('整库范围不包含使用手册。')}><LibraryBig size={12} aria-hidden="true" />{t('整库检索')}</span>}{message.references?.map((reference, referenceIndex) => {
                if (message.inlineReferences?.some(item => item.reference.kind === reference.kind && item.reference.id === reference.id)) return null;
                const item = resolveAiReference(library.notebook, reference);
                return <button type="button" key={`${reference.kind}:${reference.id}`} disabled={!item} title={item?.detail} onClick={() => openObject(reference)}>@{message.referenceNames?.[referenceIndex] ?? item?.label ?? t('引用对象不可用')}</button>;
              })}</div>}
              {(message.libraryGuidance || !!message.skillNames?.length) && <details className="mewiki-ai-message-skills"><summary>{t('本次生效规则')}</summary>{message.libraryGuidance && <span>{t('资料库默认规范')}</span>}{message.skillNames?.map((name, skillIndex) => <span key={skillIndex}>{name}</span>)}</details>}
              {!!message.materialIds?.length && <div className="mewiki-ai-message-materials" aria-label={t('消息辅助材料')}>{message.materialIds.map(id => {
                const material = session.materials?.find(item => item.id === id);
                return <button key={id} type="button" title={material?.name} aria-label={material ? t`查看材料：${material.name}` : t('辅助材料不可用')} disabled={!material} onClick={() => setMaterialPreview(material!)}><FileText size={12} /><span>{material?.name ?? t('辅助材料不可用')}</span></button>;
              })}</div>}
              {message.selection && <blockquote className="mewiki-ai-message-quote"><strong>{message.selection.noteTitle}</strong><span>{message.selection.text}</span></blockquote>}
              {!!message.images?.length && <AiImagePreviews images={message.images} />}
              {session.messageEdit?.index === index && message.role === 'user' ? <form className="mewiki-ai-message-editor" onSubmit={event => void run(event, false, true)}>
                {!!recoveredEditReferences.length && <div className="mewiki-ai-message-references" aria-label={t('原消息引用')}>{recoveredEditReferences.map(reference => {
                  const item = resolveAiReference(library.notebook, reference);
                  return <button key={`${reference.kind}:${reference.id}`} type="button" disabled={!item} onClick={() => openObject(reference)}>@{item?.label ?? t('引用对象不可用')}</button>;
                })}</div>}
                <label className="visually-hidden" htmlFor="mewiki-ai-message-edit">{t('编辑消息内容')}</label>
                <AiDraftReferences input={editRef} text={session.messageEdit.content} references={session.messageEdit.inlineReferences ?? []} onOpen={openReplyNote} onRemove={inline => removeDraftRow(inline, true)} suspended={panelHidden || settingsOpen}>
                <textarea ref={editRef} id="mewiki-ai-message-edit" value={session.messageEdit.content} readOnly={!storageReady || mutating} maxLength={12000} rows={3}
                  onChange={event => changeMessage(event.currentTarget)} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => { composing.current = false; changeMessage(event.currentTarget); }}
                  onKeyDown={event => {
                    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                    if (event.key === 'Escape' && activePanel !== 'references') { event.preventDefault(); event.stopPropagation(); cancelMessageEdit(); }
                    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); if (canResend) event.currentTarget.form?.requestSubmit(); }
                  }} />
                </AiDraftReferences>
                {editSelectionError && <p role="alert">{localizeError(editSelectionError)}</p>}
                {editedContext.error && <p role="alert">{localizeError(editedContext.error)}</p>}
                {session.messageEdit.inlineReferencesInvalid && <p role="alert">{t('句内引用已失效，请检查引用文字后重新选择。')} <button type="button" className="mewiki-ai-text-button" onClick={() => publish(current => ({ ...current, messageEdit: current.messageEdit ? { ...current.messageEdit, inlineReferences: [], inlineReferencesInvalid: undefined } : undefined }))}>{t('清除失效引用')}</button></p>}
                <div><AiReferencePicker state={library.notebook} open={activePanel === 'references'} initialQuery={mentionQuery} disabled={!storageReady || mutating || !!editedContext.error}
                  onOpenChange={open => referencePickerOpen(open, editRef.current)} onSelect={addReference} />
                  <button type="button" onClick={cancelMessageEdit}>{t('取消编辑')}</button><button type="submit" disabled={!canResend}>{t('重新发送')}</button></div>
              </form> : !!message.content && (message.role === 'assistant' ? <TextOutput text={message.content} markdown /> : renderUserText(message))}
              </div>
              {message.role === 'assistant' && renderProposals(session.proposals.filter(proposal => message.activity?.proposalIds.includes(proposal.id)))}
              <div className="mewiki-ai-message-actions">
                {message.role === 'user' && !session.messageEdit && <button type="button" data-ui="icon-action" aria-label={t('编辑消息')} title={t('编辑消息')} disabled={mutating || clearing || !!adjustingIds.length || workspace.switching || library.busy || message.content.length > 12000} onClick={event => editMessage(index, event.currentTarget)}><Pencil size={13} /></button>}
                {!!message.content && <button type="button" data-ui="icon-action" aria-label={copied === copyId ? t('已复制') : t('复制消息')} title={copied === copyId ? t('已复制') : t('复制消息')} disabled={running && index === messages.length - 1} onClick={() => void copyText(message.content, copyId)}>{copied === copyId ? <Check size={13} /> : <Copy size={13} />}</button>}
                {message.role === 'assistant' && message.status && ['error', 'interrupted', 'cancelled'].includes(message.status) && <span>{message.status === 'error' ? t('发送失败') : message.status === 'cancelled' ? t('已停止') : t('已中断')}</span>}
                {message.role === 'assistant' && message.status === 'partial' && <span>{t('部分完成')}</span>}
                {retryAvailable && index === lastAssistant && (!session.failure || session.failure.recovery === 'retry') && <button type="button" data-ui="icon-action" aria-label={t('重试任务')} title={retrySeconds ? t`${retrySeconds} 秒后可重试` : t('重试任务')} disabled={!readyToRun || settingsLoading || !settings || !!retrySeconds} onClick={() => void run(undefined, true)}><RotateCcw size={13} /></button>}
                {continueAvailable && !taskCanContinue && index === lastAssistant && <button type="button" data-ui="icon-action" aria-label={t('继续剩余任务')} title={t('继续剩余任务')} disabled={!readyToRun || settingsLoading || !settings} onClick={() => void run(undefined, false, false, true)}><Play size={13} /></button>}
              </div>
            </article>;
          })}
        </div>
      </section>
      <div className="mewiki-ai-task-status" aria-live="polite">
        {settingsLoading && <p role="status">{t('正在加载 AI 服务…')}</p>}
        {settingsError && <p className="mewiki-ai-error" role="alert">{localizeError(settingsError)} <button type="button" className="mewiki-ai-text-button" disabled={settingsLoading} onClick={() => { setSettingsLoading(true); setSettingsError(''); setSettingsAttempt(value => value + 1); }}>{t('重新加载服务')}</button></p>}
        {!settingsLoading && settings && !settings.providers.length && <p>{t('请先配置 AI 服务，再运行笔记任务。')} <button type="button" className="mewiki-ai-text-button" onClick={() => { close(); onSettings(); }}>{t('前往 AI 服务设置')}</button></p>}
        {running && <p role="status" className="mewiki-ai-current-progress">{currentProgressLabel()}</p>}
        {session.editTask && <details className="mewiki-ai-edit-task">
          <summary>{session.editTask.completed ? t('编辑方案已生成') : t('长笔记编辑进度')}</summary>
          <p>{session.editTask.goal}</p>
          {session.editTask.decisions && <p>{session.editTask.decisions}</p>}
          <p>{t`已检查 ${session.editTask.reviewed.length} 个章节`}</p>
          {session.editTask.next && <p>{session.editTask.next}</p>}
        </details>}
        {taskCanContinue && <p><button type="button" className="mewiki-ai-text-button" disabled={!readyToRun || settingsLoading || !settings || !!retrySeconds} onClick={() => void run(undefined, false, false, true)}>{t('继续编辑任务')}</button></p>}
        {session.status === 'cancelled' && <p role="status">{t('任务已停止，已生成的结果仍可查看。')}</p>}
        {session.status === 'interrupted' && <p role="status">{t('上次任务已中断，已生成的结果仍可查看。')}</p>}
        {session.proposals.length >= AI_SESSION_PROPOSAL_LIMIT && <p>{t('本会话建议已达到上限，请新建会话后继续。')}</p>}
        {blockedReason && <p>{localizeError(blockedReason)}</p>}
        {!storageReady && !storageError && <p role="status">{t('正在读取 AI 对话…')}</p>}
        {legacyWarning && <p className="mewiki-ai-error" role="status">{t('已迁移可读取的旧对话。无法读取的旧记录仍保留在原处。')}</p>}
        {storageError && (activePanel !== 'history' || storageError !== conversationError) && <p className="mewiki-ai-error" role="alert">{localizeError(storageError)} <button type="button" className="mewiki-ai-text-button" disabled={mutating} onClick={() => {
          if (storageReady) void persist(sessionRef.current);
          else { setStorageError(''); setStorageAttempt(attempt => attempt + 1); }
        }}>{storageReady ? t('重试保存') : t('重新读取')}</button></p>}
        {session.error && <p className="mewiki-ai-error" role="alert">{localizeError(session.error)}{session.failure?.recovery === 'settings' && <> <button type="button" className="mewiki-ai-text-button" onClick={() => { close(); onSettings(); }}>{t('前往 AI 服务设置')}</button></>}{!!retrySeconds && <span className="mewiki-ai-retry-wait">{t`${retrySeconds} 秒后可重试`}</span>}</p>}
        {session.failure?.recovery === 'revise' && session.lastRequest && <p><button type="button" className="mewiki-ai-text-button" disabled={!availableToRun} onClick={event => {
          const index = session.history.findIndex(message => message.id === session.lastRequest?.messageId && message.role === 'user');
          if (index >= 0) editMessage(index, event.currentTarget);
        }}>{t('修改要求后重新发送')}</button></p>}
        {actionError && actionError !== storageError && (activePanel !== 'history' || actionError !== conversationError) &&
          <p className="mewiki-ai-error" role="alert">{localizeError(actionError)}</p>}
        {selectionError && <p className="mewiki-ai-error" role="alert">{localizeError(selectionError)}</p>}
        {materialError && <p className="mewiki-ai-error" role="alert">{localizeError(materialError)}</p>}
        {referenceError && <p className="mewiki-ai-error" role="alert">{localizeError(referenceError)}{session.inlineReferencesInvalid && <> <button type="button" className="mewiki-ai-text-button" onClick={() => publish(current => ({ ...current, inlineReferences: [], inlineReferencesInvalid: undefined, referenceMode: 'explicit' }), 'now')}>{t('清除失效引用')}</button></>}</p>}
        {guidance.error && <p className="mewiki-ai-error" role="alert">{localizeError(guidance.error)}{guidanceState.error && <> <button type="button" className="mewiki-ai-text-button" onClick={() => {
          try { setGuidanceState({ value: readAiLibraryGuidance(libraryId, localStorage), error: '' }); }
          catch (cause) { setGuidanceState(current => ({ ...current, error: errorMessage(cause) })); }
        }}>{t('重新读取规范')}</button></>}</p>}
        {notice && <p role="status">{localizeError(notice)}</p>}
        {copied && <p role="status">{t('已复制')}</p>}
      </div>
      </div>
      </div>
      {!following && <button type="button" className="mewiki-ai-jump-latest" onClick={scrollToLatest}><ArrowDown size={13} /><span>{t('返回最新消息')}</span></button>}
    </div>
    <form className="mewiki-ai-task-form" data-footer-collapsed={footerCollapsed} onSubmit={event => void run(event)}>
      {clearing && <div className="mewiki-ai-clear-confirmation" role="group" aria-label={t('清空会话确认')}>
        <p>{submission ? t('清空当前聊天，保留外部建议和版本记录。') : t('清空当前对话、建议和撤回记录，其他对话与已应用的内容保留。')}</p>
        <div><button type="button" disabled={mutating} onClick={clearSession}>{t('确认清空')}</button><button type="button" disabled={mutating} onClick={() => setClearing(false)}>{t('取消')}</button></div>
      </div>}
      <AiMaterials key={`${libraryId}:${session.conversationId}`} libraryId={libraryId} materials={session.materials ?? []} activeIds={session.activeMaterialIds ?? []}
        disabled={!storageReady || running || mutating || clearing || workspace.switching || !!session.messageEdit || !!adjustingIds.length} onBusyChange={setMaterialImporting} onPreview={setMaterialPreview}
        onAdd={async material => {
          const current = sessionRef.current;
          if (!mounted.current || current.conversationId !== session.conversationId || current.libraryId !== material.libraryId) return;
          const materials = addAiMaterial(current.materials ?? [], material);
          const activeMaterialIds = [...new Set([...(current.activeMaterialIds ?? []), material.id])];
          if (activeMaterialIds.length > 6) throw new Error('一次最多使用 6 份辅助材料。');
          const next = { ...current, materials, activeMaterialIds };
          if (!await saveBeforeChanging(next)) throw new Error('AI 会话未能保存，请保持窗口打开。');
        }} onRemove={id => {
          const current = sessionRef.current, activeMaterialIds = (current.activeMaterialIds ?? []).filter(item => item !== id);
          const referenced = current.history.some(message => message.materialIds?.includes(id));
          const next = { ...current, activeMaterialIds, materials: referenced ? current.materials : current.materials?.filter(item => item.id !== id) };
          publish(next, 'now');
        }}>
      <div className="mewiki-ai-composer">
        <div ref={composerContentRef} className="mewiki-ai-composer-content">
        {(session.libraryScope || !!visibleReferences.length) && <div className="mewiki-ai-object-context" aria-label={t('本次引用')}>
          {session.libraryScope && <span className="mewiki-ai-reference-tag" data-scope="library" title={t('整库范围不包含使用手册。')}><span><LibraryBig size={12} aria-hidden="true" />{t('整库检索')}</span><button type="button" data-ui="icon-action" aria-label={t('移除整库检索')} title={t('移除整库检索')} disabled={mutating || clearing || !!session.messageEdit} onClick={() => changeLibraryScope(false, false)}><X size={12} /></button></span>}
          {visibleReferences.map(reference => {
            const item = resolveAiReference(library.notebook, reference);
            return <span key={`${reference.kind}:${reference.id}`} className="mewiki-ai-reference-tag" data-implicit={composerContext.value?.implicit || undefined} data-missing={!item || undefined} title={item?.detail}>
              <button type="button" disabled={!item} onClick={() => openObject(reference)}>{composerContext.value?.implicit ? `${currentScopeLabel} · ` : '@'}{item?.label ?? t('引用对象不可用')}</button>
              <button type="button" data-ui="icon-action" aria-label={t`移除引用：${item?.label ?? reference.id}`} title={t('移除引用')} disabled={mutating || clearing || !!session.messageEdit} onClick={() => publish(current => ({ ...current, referenceMode: 'explicit', references: current.references?.filter(value => value.kind !== reference.kind || value.id !== reference.id) }), 'now')}><X size={12} /></button>
            </span>;
          })}
        </div>}
        {session.selection && <div className="mewiki-ai-selection" role="group" aria-label={blockReference ? t('本行内容') : t('选中文字')}>
          <button type="button" className="mewiki-ai-selection-source" title={session.selection.noteTitle} onClick={() => openReplyNote(session.selection!.noteId, session.selection!.blocks[0]?.id)}><FileText size={13} /><span title={session.selection.noteTitle}>{session.selection.noteTitle || t('未命名笔记')}</span></button>
          <button type="button" data-ui="icon-action" aria-label={blockReference ? t('移除本行内容') : t('移除选中文字')} title={blockReference ? t('移除本行内容') : t('移除选中文字')} disabled={mutating || clearing || !!session.messageEdit} onClick={() => publish(current => ({ ...current, selection: undefined, referenceMode: 'explicit' }), 'now')}><X size={13} /></button>
          <blockquote title={session.selection.text}>{session.selection.text}</blockquote>
        </div>}
        {!!session.draftImages?.length && <AiImagePreviews images={session.draftImages} disabled={mutating || clearing} onRemove={index => {
          setImagePasteError('');
          publish(current => ({ ...current, draftImages: current.draftImages?.filter((_, at) => at !== index) }), 'now');
          promptRef.current?.focus();
        }} />}
        {imagePastePending && <p className="mewiki-ai-screenshot-status" role="status">{t('正在处理截图…')}</p>}
        {imagePasteError && <p className="mewiki-ai-screenshot-status" role="alert">{imagePasteError}</p>}
        {session.longEdit && !longEditEligible && <p className="mewiki-ai-screenshot-status" role="alert">{t('长笔记编辑需要一篇可编辑笔记和文字任务，请取消选区或整库检索。')}</p>}
        <label className="visually-hidden" htmlFor="mewiki-ai-task-prompt">{t('任务要求')}</label>
        <AiDraftReferences input={promptRef} text={prompt} references={session.inlineReferences ?? []} onOpen={openReplyNote} onRemove={removeDraftRow} suspended={panelHidden || settingsOpen}>
        <textarea ref={promptRef} id="mewiki-ai-task-prompt" value={prompt} onFocus={revealPrompt} onBlur={event => {
          const input = event.currentTarget;
          lastPromptSelection.current = { text: input.value, start: input.selectionStart, end: input.selectionEnd };
        }} onChange={event => changePrompt(event.currentTarget)} onPaste={event => void pasteImages(event)} readOnly={!storageReady || mutating} disabled={clearing} maxLength={12000} rows={2} placeholder={t('向 AI 提问，或描述要完成的笔记任务…')} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => { composing.current = false; changePrompt(event.currentTarget); }} onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current) return;
          event.preventDefault();
          if (canRun) event.currentTarget.form?.requestSubmit();
        }} />
        </AiDraftReferences>
        </div>
        <div className="mewiki-ai-composer-controls">
          {!session.messageEdit && <AiReferencePicker state={library.notebook} open={activePanel === 'references'} initialQuery={mentionQuery} current={currentObject} libraryScope={!!session.libraryScope} selectionLocked={!!session.selection} onPinCurrent={() => { if (currentObject) pinReference(currentObject); }} onLibraryScopeChange={changeLibraryScope} disabled={!storageReady || mutating || clearing}
            onOpenChange={open => referencePickerOpen(open, promptRef.current)} onSelect={addReference} />}
          <AiSkillsPanel guidance={guidanceState.value} selectedIds={session.skillIds ?? []} disabled={running || mutating || clearing || !!session.messageEdit || !!guidanceState.error} open={activePanel === 'skills'} onOpenChange={open => setActivePanel(panel => open ? 'skills' : panel === 'skills' ? null : panel)} onSave={saveGuidance} onSelectionChange={skillIds => publish(current => ({ ...current, skillIds }), 'now')} prompt={prompt} moduleId={currentReference?.kind === 'symbol' ? 'symbols' : currentReference?.kind === 'term' ? 'terms' : currentReference?.kind === 'map' ? 'maps' : library.notebook.view === 'foundations' ? 'foundations' : 'notes'} />
          <button type="button" className="mewiki-ai-edit-mode" data-ui="icon-action" aria-label={t('长笔记编辑')} title={t('长笔记编辑')} aria-pressed={!!session.longEdit} disabled={!storageReady || mutating || running || clearing || !!session.messageEdit || !longEditEligible && !session.longEdit} onClick={() => publish(current => ({ ...current, longEdit: !current.longEdit }), 'now')}><ListTree size={15} /></button>
          <div ref={quickMenuRef} className="mewiki-ai-quick-menu" onKeyDown={event => {
            if (event.key === 'Escape' && activePanel === 'quick') { event.preventDefault(); event.stopPropagation(); setActivePanel(null); quickTriggerRef.current?.focus(); }
          }} onBlur={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setActivePanel(panel => panel === 'quick' ? null : panel); }}>
            <button ref={quickTriggerRef} type="button" data-ui="icon-action" aria-label={t('快捷提问')} title={t('快捷提问')} aria-expanded={activePanel === 'quick'} aria-controls="mewiki-ai-quick-prompts" disabled={mutating || clearing} onClick={() => setActivePanel(panel => panel === 'quick' ? null : 'quick')}><Sparkles size={15} /></button>
            {activePanel === 'quick' && <div className="mewiki-ai-quick-options" id="mewiki-ai-quick-prompts" role="group" aria-label={t('快捷提问')}>{quickPrompts.map(item => <button type="button" key={item.label} onClick={() => quickPrompt(item.task, currentReference)}><MessageSquareText size={14} /><span>{item.label}</span></button>)}</div>}
          </div>
          <details ref={modelMenuRef} open={activePanel === 'model'} className="mewiki-ai-model-menu" onToggle={event => {
            const open = event.currentTarget.open;
            setActivePanel(panel => open ? 'model' : panel === 'model' ? null : panel);
          }} onBlur={event => {
            if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setActivePanel(panel => panel === 'model' ? null : panel);
          }} onKeyDown={event => {
            if (event.key !== 'Escape' || !event.currentTarget.open) return;
            event.preventDefault(); event.stopPropagation(); setActivePanel(null);
            event.currentTarget.querySelector('summary')?.focus();
          }}>
            <summary role="button" aria-label={t('模型设置')} title={provider ? `${provider.name} · ${model}` : t('模型设置')}><Cpu size={13} aria-hidden="true" /><span>{model || t('选择模型')}</span><ChevronDown size={12} aria-hidden="true" /></summary>
            <div className="mewiki-ai-model-options">
              <fieldset disabled={running || mutating || settingsLoading || clearing}>
                <legend className="visually-hidden">{t('模型设置')}</legend>
                <label htmlFor="mewiki-ai-run-provider"><span>{t('服务')}</span><select aria-label={t('AI 服务')} id="mewiki-ai-run-provider" value={providerId} onChange={event => {
                  setProviderId(event.target.value); setModel(settings?.providers.find(item => item.id === event.target.value)?.model ?? '');
                }}>
                  {!settings?.providers.length && <option value="">{t('尚未添加 AI 服务')}</option>}
                  {settings?.providers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></label>
                <label htmlFor="mewiki-ai-run-model"><span>{t('模型')}</span><input aria-label={t('本次模型')} id="mewiki-ai-run-model" value={model} onChange={event => setModel(event.target.value)} maxLength={256} autoComplete="off" spellCheck={false} /></label>
              </fieldset>
              <div className="mewiki-ai-model-scope"><FileText size={13} aria-hidden="true" /><span>{noteCount === 1 ? t('1 篇笔记与词典') : t`${noteCount} 篇笔记与词典`}</span><span role="img" aria-label={modelScopeInfo} title={modelScopeInfo} tabIndex={0}><Info size={13} aria-hidden="true" /></span></div>
            </div>
          </details>
          <button type="button" data-ui="icon-action" aria-label={t('跟随 AI 修改')} title={t('跟随 AI 修改')} aria-pressed={liveFollowing} onClick={toggleLiveReview}><Eye size={15} /></button>
          {running ? <button type="button" className="mewiki-ai-send mewiki-ai-stop" aria-label={t('停止任务')} title={t('停止任务')} onClick={stop}><Square size={15} fill="currentColor" /></button>
            : <button type="submit" className="mewiki-ai-send" aria-label={t('发送消息')} title={t('发送消息')} disabled={!canRun}><ArrowUp size={18} /></button>}
        </div>
      </div>
      </AiMaterials>
      <div className="mewiki-ai-footer-controls">
      <button type="button" className="mewiki-ai-footer-handle" aria-label={footerCollapsed ? t('展开底部导航栏') : t('收起底部导航栏')} title={footerCollapsed ? t('展开底部导航栏') : t('收起底部导航栏')} aria-expanded={!footerCollapsed} aria-controls="mewiki-ai-session-bar" onClick={toggleFooter}><span aria-hidden="true" /></button>
      <footer id="mewiki-ai-session-bar" className="mewiki-ai-session-bar" hidden={footerCollapsed}>
        <div id="mewiki-ai-session-navigation" className="mewiki-ai-session-navigation" hidden={footerCollapsed}>
        <AiConversationPanel
          loading={savedConversations === null && !conversationError}
          sessions={activePanel === 'history' && savedConversations ? listAiConversations<AiConversationSummary>(savedConversations, {
            ...session, review: summarizeExternalReview(session),
          }) : []}
          reviews={activePanel === 'history' && historyReviewsEnabled ? {
            notes: new Map(library.notebook.notes.map(note => [note.id, note])),
            applying: applyingReviews, conflict: historyConflict, approve: approveReviewBatches, open: openReviewBatch,
            versions: openVersions, clearConflict: () => { setHistoryConflict(undefined); setConversationError(''); setActionError(''); },
            blocked: blockedReason || storageError || (running || materialImporting || imagePastePending ? t('请等待当前任务结束后应用建议。') : ''),
          } : undefined}
          currentId={session.conversationId!} open={activePanel === 'history'} unavailable={!storageReady}
          disabled={mutating || clearing || !!adjustingIds.length} error={conversationError} onOpenChange={openHistory} onSelect={selectConversation} onCreate={newConversation} />
        <span className="mewiki-ai-session-title" title={conversationTitle}>{conversationTitle}</span>
        <div role="toolbar" aria-label={t('AI 会话操作')}>
          <button type="button" data-ui="icon-action" aria-label={t('复制对话')} title={t('复制对话')} disabled={running || !messages.some(message => !!message.content)} onClick={() => void copyText(copyAiConversationText(messages, t('你'), t('觅维')), 'conversation')}>{copied === 'conversation' ? <Check size={14} /> : <Copy size={14} />}</button>
          <AiUsagePanel session={session} open={activePanel === 'usage'} onOpenChange={openUsage} />
          <AiMemoryPanel value={session.memoryInstructions ?? ''} count={session.history.length} open={activePanel === 'memory'} disabled={!storageReady || running || mutating || clearing || !!session.messageEdit} onOpenChange={open => setActivePanel(panel => open ? 'memory' : panel === 'memory' ? null : panel)} onChange={memoryInstructions => publish(current => ({ ...current, memoryInstructions }))} />
          <AiProductHelp open={activePanel === 'help'} onOpenChange={open => setActivePanel(panel => open ? 'help' : panel === 'help' ? null : panel)} onOpenModule={(id: AiProductModuleId) => openObject({ kind: 'module', id })} />
          <button type="button" data-ui="icon-action" aria-label={t('清空会话')} title={t('清空会话')} disabled={!storageReady || running || mutating || clearing || !!adjustingIds.length} onClick={() => { setActivePanel(null); setClearing(true); }}><Eraser size={14} /></button>
          <button type="button" data-ui="icon-action" aria-label={t('AI 服务设置')} title={t('AI 服务设置')} onClick={() => { close(); onSettings(); }}><Settings2 size={14} /></button>
        </div>
        </div>
      </footer>
      </div>
    </form>
    {reviewHost && versions && submission && createPortal(<AiReviewVersions key={versions.id} state={library.notebook}
      session={session} proposals={submission.proposals} selected={versions} onSelect={selectVersions} onClose={closeReview}
      blocked={blockedReason || storageError || (running ? t('请等待当前任务结束后应用建议。') : '')} error={actionError}
      onDecision={(items, decision) => approveReviewBatches(submissionBatches(session, items), decision)}
      busy={mutating} pageControls={reviewControls} panelControls={reviewActions} />, reviewHost)}
    {reviewHost && showReview && createPortal(<AiProposalReview proposal={previewProposal ?? null} proposals={(liveDraft && previewId === liveDraft.id ? [...pendingProposals, liveDraft] : pendingProposals)
      .filter(item => submitted.has(item.id) === externalPreview)} onVersions={externalPreview ? selectVersions : undefined} state={library.notebook} libraryId={libraryId} changes={session.changes} sectionReviewGroups={session.sectionReviewGroups}
      disabledReason={blockedReason || storageError} mutating={mutating} running={running} streaming={previewId === liveDraft?.id} autoFollow={liveFollowing} onStop={stop}
      onApply={group => { if (previewProposal && previewProposal !== liveDraft) void changeProposal(previewProposal, false, group); }} onClose={closeReview} onSelect={selectReview} focusKey={previewSelection?.focus} pageControls={reviewControls} panelControls={reviewActions}
      onApplyItem={proposal => void changeProposal(proposal, false, undefined, true)} onReject={proposal => rejectProposal(proposal)} onRevise={reviseProposal}
      onEditingChange={adjustingChanged}
      onOpenNote={(noteId) => {
        const snapshot = controller.getSnapshot();
        if (snapshot.busy || snapshot.status === 'loading' || access.current.switching || mutatingRef.current || !snapshot.notebook.notes.some(note => note.id === noteId)) return;
        closeReview(); controller.setState({ ...openLibraryNote(snapshot.notebook, noteId, false), open: true });
      }} />, reviewHost)}
    {confirmation}
    <AiMaterialPreview material={materialPreview} onClose={() => setMaterialPreview(null)} />
  </section></ResearchNoteLinkContext.Provider>;
}
