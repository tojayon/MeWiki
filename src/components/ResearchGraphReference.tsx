import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, RefreshCw, Replace } from "lucide-react";
import type { CardProps, MeGraphApi, Point, Vertex } from "megraph";
import { makeCard, runCommands, type CardRegistry } from "megraph";
import { scene } from "megraph/svg";
import { cardSize, nodeReference, referenceCommands } from "megraph-mewiki/commands";
import { readReference, referenceAddress, type Reference } from "megraph-mewiki/protocol";
import { parseDiagramGraph } from "../domain/researchDiagram.ts";
import { findResearchBlock } from "../domain/researchBlockTree.ts";
import type { ResearchNotebookState } from "../domain/researchNotebook.ts";
import { isDeferredNote } from "../domain/researchNoteCatalog.ts";
import { useLocale } from "../i18n/react.ts";
import { localizeError, t } from "../i18n/locale.ts";
import { LibraryWorkspaceContext, type LibraryWorkspace } from "../state/LibraryWorkspaceContext.ts";
import { useResearchContentLibrary } from "../state/ResearchContentLibraryContext.ts";
import { resolveNoteEmbed } from "../domain/researchNoteEmbed.ts";
import { ResearchReferenceBlocks } from "./ResearchReadOnlyContent.tsx";
import { freezeSelection, readSelection, selectionAddress, type NativeSelection, type SelectionAddress } from "../integrations/referenceSelection.ts";
import { NativeContent, Changes } from "../integrations/NativeReferenceContent.tsx";
import DeviceInspectorModal from "./DeviceInspectorModal.tsx";
import { ResearchNoteContentPicker } from "./ResearchNoteEmbedPicker.tsx";
import "./ResearchGraphReference.css";

type Fixed = { key: string; state?: ResearchNotebookState };
type Request = { kind: "pick"; node?: Vertex; at?: Point } | { kind: "read" | "check"; node: Vertex };
type Commit = (value: Reference, title?: string) => void;
const message = (error: unknown) => localizeError(error instanceof Error ? error.message : String(error));

// The editor clones the payload on selection and drag. Key validation by all
// stored fields, never by an unverified digest or object identity alone.
function useFixed(selection?: NativeSelection) {
  const key = selection ? JSON.stringify(selection) : "";
  const [result, setResult] = useState<Fixed>();
  useEffect(() => {
    if (!key) return;
    let active = true;
    void readSelection(JSON.parse(key)).then(state => {
      if (active) setResult({ key, state });
    }, () => { if (active) setResult({ key }); });
    return () => { active = false; };
  }, [key]);
  return result?.key === key ? result : undefined;
}

function matching(workspace: LibraryWorkspace | null, address: SelectionAddress) {
  return workspace && !workspace.switching && workspace.profile.id === address.libraryId;
}
type SourceTarget = { noteId: string; blockIds: string[] };
function SourceDialog({ workspace, initial, close }: {
  workspace: LibraryWorkspace; initial: SourceTarget; close: () => void;
}) {
  const { notebook } = useResearchContentLibrary();
  const [target, setTarget] = useState(initial);
  const [error, setError] = useState("");
  const note = notebook.notes.find(n => n.id === target.noteId);
  const pending = note && isDeferredNote(note);
  const ref = useRef<HTMLDivElement>(null);
  const controller = workspace.session.controller;
  useEffect(() => {
    if (!pending) return;
    let active = true;
    void controller.loadNotes([target.noteId]).catch(e => { if (active) setError(message(e)); });
    return () => { active = false; };
  }, [controller, target, pending]);
  const show = (next: SourceTarget) => {
    setError("");
    setTarget(next);
    ref.current?.scrollTo(0, 0);
  };
  const source = resolveNoteEmbed(notebook.notes, {
    sourceNoteId: target.noteId,
    blockIds: target.blockIds.length ? target.blockIds : note?.blocks.map(b => b.id) ?? [],
  });
  return <DeviceInspectorModal open title={t("打开原文")} testId="graph-reference-source"
    className="research-graph-reader" onClose={close}>
    <div className="research-graph-reader-actions">
      <strong>{note?.title || t("未命名笔记")}</strong>
      {target !== initial && <button type="button" onClick={() => show(initial)}>{t("返回引用位置")}</button>}
      {!!target.blockIds.length && note && <button type="button" onClick={() => show({ noteId: note.id, blockIds: [] })}>{t("查看整篇笔记")}</button>}
    </div>
    <div className="research-graph-source is-readonly" ref={ref}>
      {error ? <div role="alert">{error}</div> : pending ? <span role="status">{t("正在读取")}</span> :
        <ResearchReferenceBlocks source={source} state={notebook} error={null} staticView
          onOpenNote={(noteId, blockId) => show({ noteId, blockIds: blockId ? [blockId] : [] })} />}
    </div>
  </DeviceInspectorModal>;
}

function useSource(workspace: LibraryWorkspace | null, address: SelectionAddress) {
  const [target, setTarget] = useState<SourceTarget>();
  const same = matching(workspace, address);
  return {
    open(noteId = address.noteId, blockId?: string) {
      if (same) setTarget({ noteId, blockIds: blockId ? [blockId] : noteId === address.noteId ? address.blockIds : [] });
    },
    dialog: same && workspace && target && <SourceDialog workspace={workspace} initial={target} close={() => setTarget(undefined)} />,
  };
}

async function capture(workspace: LibraryWorkspace, address: SelectionAddress) {
  if (!matching(workspace, address)) throw Error(t("请在来源资料库中核对这张卡片。"));
  const controller = workspace.session.controller;
  await controller.loadNotes([address.noteId]);
  const snapshot = controller.getSnapshot();
  if (snapshot.status === "conflict" || snapshot.status === "error" || snapshot.status === "loading")
    throw Error(snapshot.error || t("来源资料库不可用。"));
  return freezeSelection(snapshot.notebook, address);
}

export function ReferenceCard({ node, payload, action, readOnly }: CardProps) {
  useLocale();
  const workspace = useContext(LibraryWorkspaceContext);
  const ref = readReference(payload);
  const address = referenceAddress(ref);
  const selection = ref.kind === "content" ? ref.selection : undefined;
  const fixed = useFixed(selection);
  const same = matching(workspace, address);
  const { open, dialog } = useSource(workspace, address);
  const unavailable = !same ? t("请在来源资料库中核对这张卡片。") : "";
  return <div className="research-graph-reference">
    <div className="research-graph-reference-body">
      {!selection ? <p>{node.extension?.summary}</p> : !fixed ? <span role="status">{t("正在读取")}</span> :
        fixed.state ? <NativeContent state={fixed.state} address={address} onNavigate={open} /> :
          <p role="alert">{t("引用内容与固定版本不一致，已停止展示。")}</p>}
    </div>
    <div className="research-graph-ref-actions">
      <span title={unavailable}>{!same ? t("其他资料库") : selection ? t("固定版") : t("仅链接")}</span>
      {selection && <button type="button" aria-label={t("展开阅读")} title={t("展开阅读")} disabled={!fixed?.state} onClick={() => action("read")}><BookOpen size={14}/></button>}
      <button type="button" aria-label={t("打开原文")} title={unavailable || t("打开原文")} disabled={!same || (!!selection && !fixed?.state)} onClick={() => open()}><ArrowUpRight size={15}/></button>
      {selection && <button type="button" aria-label={t("核对来源")} title={unavailable || t("核对来源")} disabled={!same || !fixed?.state} onClick={() => action("check")}><RefreshCw size={14}/></button>}
      {!readOnly && workspace && <button type="button" aria-label={t("重新选取")} title={t("重新选取")} onClick={() => action("pick")}><Replace size={14}/></button>}
    </div>
    {dialog}
  </div>;
}

function ReferencePicker({ workspace, request, commit, close }: {
  workspace: LibraryWorkspace; request: Extract<Request, { kind: "pick" }>; commit: Commit; close: () => void;
}) {
  const { notebook } = useResearchContentLibrary();
  const previous = request.node && nodeReference(request.node);
  const origin = previous && referenceAddress(previous);
  const initial = origin && matching(workspace, origin) ? origin : undefined;
  const [link, setLink] = useState(previous?.kind === "link");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  async function select(noteId: string, blockIds: string[], title?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const address = selectionAddress({ libraryId: workspace.profile.id, noteId, blockIds }, link);
      const result: Reference = link ? { kind: "link", address } : { kind: "content", selection: await capture(workspace, address) };
      if (active.current) commit(result, title);
    } catch (e) { if (active.current) setError(message(e)); }
    finally { if (active.current) setBusy(false); }
  }
  const notice = link ? t("不勾选内容块时，仅插入笔记链接。") : t("选区和推导依据随白板保存，核对后可手动更新。");
  return <ResearchNoteContentPicker state={notebook} title={t("引用笔记内容")} testId="graph-reference-picker"
    initial={initial && { sourceNoteId: initial.noteId, blockIds: initial.blockIds }}
    validateSelection={({ sourceNoteId, blockIds }) => {
      if (blockIds.length > 40) return t("请选择同一篇笔记中不超过 40 个内容块。");
      const note = notebook.notes.find(n => n.id === sourceNoteId);
      if (!note || isDeferredNote(note)) return null;
      if (blockIds.some(id => !findResearchBlock(note.blocks, id))) return t("所选内容已删除，取消勾选后可保存新范围。");
      return null;
    }}
    allowNote={link} pending={busy} countTitle={notice}
    actionLabel={request.node ? t("替换引用") : link ? t("插入链接") : t("插入引用")}
    toolbar={<label className="research-graph-link-option"><input type="checkbox" checked={link} disabled={busy}
      onChange={event => { setError(""); setLink(event.target.checked); }} />{t("仅链接")}</label>}
    notice={<div className="research-graph-ref-notice">{error ? <span role="alert">{error}</span> : notice}</div>}
    onSelect={selection => void select(selection.sourceNoteId, selection.blockIds, selection.sourceTitle)} onClose={close} />;
}

function ReferenceReader({ workspace, selection, compare, commit, close }: {
  workspace: LibraryWorkspace | null; selection: NativeSelection; compare: boolean; commit?: Commit; close: () => void;
}) {
  const fixed = useFixed(selection);
  const [candidate, setCandidate] = useState<{ snapshot: NativeSelection; state: ResearchNotebookState }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(compare);
  const [attempt, setAttempt] = useState(compare ? 1 : 0);
  const same = matching(workspace, selection);
  useEffect(() => {
    if (!attempt || !fixed?.state || !workspace || !same) return;
    let active = true;
    void capture(workspace, selection).then(async snapshot => {
      const state = await readSelection(snapshot);
      if (active) setCandidate({ snapshot, state });
    }).catch(e => { if (active) setError(message(e)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [workspace, selection, fixed, attempt, same]);
  const { open, dialog } = useSource(workspace, selection);
  const changed = candidate && candidate.snapshot.digest !== selection.digest;
  return <DeviceInspectorModal open className="research-graph-reader" title={t("阅读笔记引用")} testId="graph-reference-reader" onClose={close}>
    <div className="research-graph-reader-actions">
      <strong>{selection.title}</strong>
      {same && fixed?.state && <>
        <button type="button" onClick={() => open()}>{t("打开原文")}</button>
        <button type="button" disabled={busy} onClick={() => { setError(""); setCandidate(undefined); setBusy(true); setAttempt(n => n + 1); }}>{t("核对来源")}</button>
        {changed && commit && <button type="button" className="graph-ref-primary" onClick={() => {
          try { commit({ kind: "content", selection: candidate.snapshot }); }
          catch (e) { setError(message(e)); }
        }}>{t("更新引用")}</button>}
      </>}
    </div>
    {!same && <div role="status">{t("请在来源资料库中核对这张卡片。")}</div>}
    {same && busy && <div role="status">{t("正在读取")}</div>}
    {error && <div role="alert">{error}</div>}
    {fixed && !fixed.state && <div role="alert">{t("引用内容与固定版本不一致，已停止展示。")}</div>}
    {fixed?.state && <div className="reference-reader">
      {candidate && (changed ? <Changes fixed={fixed.state} current={candidate.state} compare /> :
        <div role="status">{t("固定版与当前原文一致。")}</div>)}
      <div className="research-graph-columns">
        <section>
          {changed && <strong>{t("固定版")} · {selection.title}</strong>}
          <NativeContent state={fixed.state} address={selection} onNavigate={open} />
        </section>
        {changed && <section>
          <strong>{t("当前原文")} · {candidate.snapshot.title}</strong>
          <NativeContent state={candidate.state} address={candidate.snapshot} onNavigate={open} />
        </section>}
      </div>
    </div>}
    {dialog}
  </DeviceInspectorModal>;
}

export function GraphReferenceDialog({ request, getApi, registry, writable, close }: {
  request: Request; getApi: () => MeGraphApi | null; registry: CardRegistry; writable: boolean; close: () => void;
}) {
  const workspace = useContext(LibraryWorkspaceContext);
  const live = useRef({ writable, workspace });
  const source = useMemo(() => request.node && nodeReference(request.node), [request.node]);
  useEffect(() => { live.current = { writable, workspace }; }, [writable, workspace]);
  function commit(value: Reference, title?: string) {
    const latest = live.current;
    const api = getApi();
    if (!api || !latest.writable || !matching(latest.workspace, referenceAddress(value)))
      throw Error(t("原白板已更新或当前只读，请下载草稿后重新打开。"));
    const graph = api.getGraph();
    const before = request.node;
    if (before && JSON.stringify(graph.nodes.find(n => n.id === before.id)?.extension) !== JSON.stringify(before.extension))
      throw Error(t("引用已变化，请重新核对。"));
    let at = request.kind === "pick" ? request.at : undefined;
    // Leave room for more sources in the same row. A context-menu point is explicit.
    if (!at && !before && graph.nodes.length && value.kind === "content") {
      const bounds = scene(graph);
      at = { x: scene({ ...graph, edges: [] }).x, y: bounds.y + bounds.height + 56 };
    }
    const { commands, ids } = referenceCommands(graph, value, at, before?.id);
    if (value.kind === "link") {
      const label = (title || t("未命名笔记")).replace(/[\p{Cc}]/gu, " ").slice(0, 512);
      const summary = value.address.blockIds.length ? t("笔记内容块链接") : t("仅链接");
      for (const cmd of commands) {
        if (cmd.kind === "card") Object.assign(cmd.card, { label, summary });
        if (cmd.kind === "update" && cmd.changes.extension) {
          const oldTitle = source?.kind === "link" && workspace?.profile.id === source.address.libraryId
            ? workspace.session.controller.getSnapshot().notebook.notes.find(n => n.id === source.address.noteId)?.title : undefined;
          if (cmd.changes.label !== undefined || before?.label === oldTitle) cmd.changes.label = label;
          cmd.changes.extension.summary = summary;
        }
      }
    }
    commands.forEach((cmd, index) => {
      if (cmd.kind === "card" && value.kind === "link") {
        // Keep link grids compact and aligned to the adapter's placement stride.
        commands[index] = { kind: "node", node: {
          ...makeCard(cmd.card, registry), width: cardSize.width, height: 118,
        } };
      }
    });
    const next = parseDiagramGraph(JSON.stringify(runCommands(graph, commands, registry)));
    if (JSON.stringify(graph) !== JSON.stringify(next)) {
      if (!api.dispatch(commands, before ? t("更新引用") : t("引用笔记内容"))) throw Error(t("引用已变化，请重新核对。"));
      api.select(ids);
      if (!before || ids.length > 1) api.fit();
    }
    close();
  }
  if (request.kind === "pick") return workspace && writable ?
    <ReferencePicker workspace={workspace} request={request} commit={commit} close={close} /> : null;
  if (source?.kind !== "content") return null;
  return <ReferenceReader workspace={workspace} selection={source.selection} compare={request.kind === "check"}
    commit={writable ? commit : undefined} close={close} />;
}

export type GraphReferenceRequest = Request;
