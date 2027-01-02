import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Check, Download, FileInput, Route, Sigma, X } from "lucide-react";
import { MeGraph, type CardProps, type CardRegistry, type MeGraphApi } from "megraph";
import { scene } from "megraph/svg";
import type { Graph } from "megraph/core";
import { MAX_GRAPH_BYTES, parseDiagramGraph } from "../domain/researchDiagram.ts";
import { localizeError, t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { LibraryWorkspaceContext } from "../state/LibraryWorkspaceContext.ts";
import { readReference, referenceAddress, wikiCardType } from "megraph-mewiki/protocol";
import { selectionAddress } from "../integrations/referenceSelection.ts";
import { GraphReferenceDialog, ReferenceCard, type GraphReferenceRequest } from "./ResearchGraphReference.tsx";
import { Formula } from "./Formula.tsx";
import sample from "./sampling.megraph?raw";
import "@xyflow/react/dist/style.css";
import "megraph/style.css";
import "./ResearchGraphDialog.css";

const cardSize = { width: 270, height: 146 };
const formulaType = "mewiki.formula.v1";
function isFormula(data: unknown): data is { tex: string } {
  return !!data && typeof data === "object" && "tex" in data && typeof data.tex === "string"
    && data.tex.length <= 500 && !/[\p{Cc}]/u.test(data.tex);
}
function formulaSummary(tex: string) {
  const value = tex.trim();
  return value && !value.includes("$") ? "$" + value + "$" : value;
}
function FormulaCard({ payload, readOnly, update }: CardProps) {
  useLocale();
  if (!isFormula(payload)) return null;
  return <div className="research-graph-formula">
    <Formula tex={payload.tex} block />
    {!readOnly && <input aria-label={t("白板公式源码")} value={payload.tex} maxLength={500} spellCheck={false}
      onChange={event => {
        const tex = event.target.value;
        if (isFormula({ tex })) update({ payload: { tex }, summary: formulaSummary(tex) });
      }} />}
  </div>;
}
const nodeTypes: CardRegistry = {
  [wikiCardType]: {
    component: ReferenceCard,
    defaultSize: { width: 392, height: 316 },
    accepts(value) {
      const ref = readReference(value);
      selectionAddress(referenceAddress(ref), ref.kind === "link");
      return true;
    },
  },
  [formulaType]: { component: FormulaCard, defaultSize: cardSize, accepts: isFormula },
};
function insertFormula(api: MeGraphApi, x: number, y: number) {
  const tex = "t_k - s";
  const id = api.addCard({ type: formulaType, x, y, label: t("觅维公式"), payload: { tex }, summary: formulaSummary(tex), tone: "blue" });
  if (id) api.select([id]);
}

export default function ResearchGraphDialog({ graph, editing, canEdit, onSave, onClose }: {
  graph: Graph; editing: boolean; canEdit: boolean; onSave: (value: Graph) => void; onClose: () => void;
}) {
  useLocale();
  const workspace = useContext(LibraryWorkspaceContext);
  const dialog = useRef<HTMLDialogElement>(null);
  const [reference, setReference] = useState<GraphReferenceRequest>();
  const canvas = useRef<HTMLDivElement>(null);
  const api = useRef<MeGraphApi>(null);
  const file = useRef<HTMLInputElement>(null);
  const [base] = useState(() => JSON.stringify(graph));
  const [draft, setDraft] = useState(graph);
  const [title, setTitle] = useState(graph.title);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Graph | "cancel">();
  const conflict = editing && base !== JSON.stringify(graph);
  const writable = editing && canEdit && !conflict;
  const modified = dirty || title !== graph.title;
  const [revision, setRevision] = useState(0);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    if (!editing || !modified) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [editing, modified]);
  function replace(value: Graph) {
    setDraft(value);
    setTitle(value.title);
    setDirty(true);
    setRevision(key => key + 1);
    setPending(undefined);
  }
  async function open(source: File | string) {
    if (!writable || loading) return;
    setError("");
    setLoading(true);
    try {
      if (typeof source !== "string" && source.size > MAX_GRAPH_BYTES) throw Error(t("白板文件超过 4 MB，请拆分后再导入。"));
      const next = parseDiagramGraph(typeof source === "string" ? source : await source.text());
      if (modified || draft.nodes.length || draft.edges.length) setPending(next);
      else replace(next);
    } catch (cause) { setError(cause instanceof SyntaxError ? t("无法读取白板，请选择有效的 .megraph 文件。") : localizeError(cause instanceof Error ? cause.message : String(cause))); }
    finally { setLoading(false); }
  }
  function close() {
    if (pending) setPending(undefined);
    else if (editing && modified) setPending("cancel");
    else onClose();
  }
  function current() {
    return { ...(api.current?.getGraph() ?? draft), title: title.trim() || "MeGraph" };
  }
  function save() {
    if (!writable || pending || loading || reference) return;
    try {
      const next = parseDiagramGraph(JSON.stringify(current()));
      if (JSON.stringify(next) !== base) onSave(next);
      onClose();
    } catch (cause) { setError(localizeError(cause instanceof Error ? cause.message : String(cause))); }
  }
  function download() {
    const value = current();
    const href = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = value.title.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_").slice(0, 100) + ".megraph";
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  function addFormula() {
    if (!api.current || !canvas.current) return;
    const { x, y, zoom } = api.current.getViewport();
    const { clientWidth, clientHeight } = canvas.current;
    const left = (clientWidth / 2 - x) / zoom - cardSize.width / 2;
    const center = (clientHeight / 2 - y) / zoom - cardSize.height / 2;
    const board = api.current.getGraph();
    const bounds = scene({ ...board, edges: [] });
    const overlaps = board.nodes.length && left < bounds.x + bounds.width && left + cardSize.width > bounds.x
      && center < bounds.y + bounds.height && center + cardSize.height > bounds.y;
    const top = overlaps ? bounds.y + bounds.height + 40 : center;
    insertFormula(api.current, left, top);
    if ((top + cardSize.height) * zoom + y > clientHeight - 64) api.current.fit();
  }
  return createPortal(<dialog ref={dialog} className="research-graph-dialog" aria-label={t("MeGraph 白板")}
    onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); close(); } }}
    onKeyDownCapture={event => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      event.stopPropagation();
      if (!writable || event.repeat || event.nativeEvent.isComposing) return;
      // A nested editor (Markdown, print settings) owns its unfinished draft.
      if (event.target instanceof Element && event.target.closest("dialog") !== event.currentTarget) return;
      // Inline labels and number fields commit on blur, before getGraph() reads the snapshot.
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) event.target.blur();
      save();
    }}
    onKeyDown={event => event.stopPropagation()}
    onCopy={event => event.stopPropagation()} onCut={event => event.stopPropagation()} onPaste={event => event.stopPropagation()}>
    <div className="research-graph-bar" role="toolbar" aria-label={t("白板工具")}>
      {editing ? <input aria-label={t("白板名称")} maxLength={250} disabled={!writable || !!pending} value={title} onChange={event => setTitle(event.target.value)} /> : <strong>{graph.title}</strong>}
      {modified && editing && <span title={t("尚未保存 · Ctrl/Cmd+S")} aria-label={t("尚未保存 · Ctrl/Cmd+S")}>●</span>}
      <div className="research-diagram-toolbar-space" />
      {writable && <>
        <input type="file" ref={file} hidden accept=".megraph" aria-label={t("白板文件")} onChange={event => {
          const selected = event.target.files?.[0]; event.target.value = "";
          if (selected) void open(selected);
        }} />
        <button type="button" data-ui="icon-action" disabled={!!pending || loading} aria-label={t("导入 .megraph")} title={t("导入 .megraph")} onClick={() => file.current?.click()}><FileInput size={16} /></button>
        <button type="button" data-ui="icon-action" disabled={!!pending || loading} aria-label={t("载入采样流程图")} title={t("载入采样流程图")} onClick={() => void open(sample)}><Route size={16} /></button>
        {workspace && <button type="button" data-ui="icon-action" disabled={!!pending || loading || workspace.switching} aria-label={t("引用笔记内容")} title={t("引用笔记内容")} onClick={() => setReference({ kind: "pick" })}><BookOpen size={16} /></button>}
        <button type="button" data-ui="icon-action" disabled={!!pending || loading} aria-label={t("插入觅维公式卡片")} title={t("插入觅维公式卡片")} onClick={addFormula}><Sigma size={16} /></button>
      </>}
      <button type="button" data-ui="icon-action" aria-label={t("下载 .megraph")} title={t("下载 .megraph")} onClick={download}><Download size={16} /></button>
      {editing && <button type="button" data-ui="icon-action" disabled={!writable || !!pending || loading} aria-label={t("保存到笔记")} title={t("保存到笔记")} onClick={save}><Check size={17} /></button>}
      <button type="button" data-ui="icon-action" aria-label={editing ? t("取消编辑") : t("关闭白板")} title={editing ? t("取消编辑") : t("关闭白板")} onClick={close}><X size={17} /></button>
    </div>
    {pending && <div className="research-graph-confirm" role="alert">
      {pending === "cancel" ? t("放弃未保存的白板修改？") : t("用导入的图形替换当前草稿？保存后才会写入笔记。")}
      <button type="button" onClick={() => setPending(undefined)}>{t("取消")}</button>
      <button type="button" onClick={() => pending === "cancel" ? onClose() : replace(pending)}>{pending === "cancel" ? t("放弃修改") : t("替换草稿")}</button>
    </div>}
    {(error || (editing && !writable)) && <div role="alert" className="research-diagram-error">{!writable ? t("原白板已更新或当前只读，请下载草稿后重新打开。") : error}</div>}
    <div ref={canvas} className="research-graph-canvas" inert={!!pending || loading}>
      <MeGraph key={revision} initial={draft} apiRef={api} mode={writable ? "compact" : "viewer"} nodeTypes={nodeTypes}
        onChange={() => { setDirty(true); setError(""); }} onSave={save}
        onCardAction={({ node, name }) => {
          if (name === "pick" && writable && workspace) setReference({ kind: "pick", node });
          else if (name === "read" || name === "check") setReference({ kind: name, node });
        }}
        contextMenu={({ target, at }) => target.kind === "canvas" && writable
          ? [{ label: t("插入觅维公式卡片"), run: instance => insertFormula(instance, at.x, at.y) },
            ...(workspace ? [{ label: t("引用笔记内容"), run: () => setReference({ kind: "pick", at }) }] : [])] : []} />
    </div>
    {reference && <GraphReferenceDialog request={reference} getApi={() => api.current} registry={nodeTypes} writable={writable}
      close={() => setReference(undefined)} />}
  </dialog>, document.body);
}
