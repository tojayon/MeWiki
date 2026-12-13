import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { localizeError, t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { aiFloatingBounds, clampAiPanelFrame, resizeAiPanelFrame, type AiPanelFrame, type AiResizeEdge } from "./aiFloatingPanelLayout.ts";
import { useResearchMediaSource } from "./useResearchMediaSource.ts";
import { ResearchPdfWindowContext, type ResearchPdfRequest } from "./ResearchPdfWindowContext.ts";
import "./ResearchPdfWindow.css";

const ResearchPdfReader = lazy(() => import("./ResearchPdfReader.tsx"));
const edges = ["n", "e", "s", "w", "ne", "nw", "se", "sw"] as const;
const edgeLabels = {
  n: "调整上边框", e: "调整右边框", s: "调整下边框", w: "调整左边框",
  ne: "调整右上角", nw: "调整左上角", se: "调整右下角", sw: "调整左下角",
} as const;

export default function ResearchPdfWindowProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<(ResearchPdfRequest & { sequence: number }) | null>(null);
  const open = useCallback((document: ResearchPdfRequest) => setRequest(current => ({ ...document, sequence: (current?.sequence ?? 0) + 1 })), []);
  return <ResearchPdfWindowContext.Provider value={open}>
    {children}
    {request && <ResearchPdfWindow request={request} sequence={request.sequence} onClose={() => {
      setRequest(null);
      if (request.returnFocus.isConnected) request.returnFocus.focus({ preventScroll: true });
    }} />}
  </ResearchPdfWindowContext.Provider>;
}

function ResearchPdfWindow({ request, sequence, onClose }: { request: ResearchPdfRequest; sequence: number; onClose: () => void }) {
  useLocale();
  const root = useRef<HTMLElement>(null);
  const [frame, setFrame] = useState<AiPanelFrame | null>(null);
  const gesture = useRef<{ pointerId: number; edge: AiResizeEdge | "move"; x: number; y: number; frame: AiPanelFrame } | null>(null);
  const view = useResearchMediaSource(request.source);
  useLayoutEffect(() => {
    const fit = () => {
      const bounds = aiFloatingBounds(root.current);
      const width = Math.min(860, bounds.width * .58), height = bounds.height * .78;
      setFrame(current => clampAiPanelFrame(current ?? {
        x: bounds.left + bounds.width - width - 24, y: bounds.top + 48, width, height,
      }, bounds));
    };
    fit();
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("scroll", fit);
    return () => {
      window.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("scroll", fit);
    };
  }, []);
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, [sequence]);

  const begin = (event: PointerEvent<HTMLElement>, edge: AiResizeEdge | "move") => {
    if (!frame || gesture.current || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { pointerId: event.pointerId, edge, x: event.clientX, y: event.clientY, frame };
  };
  const finish = (event: PointerEvent<HTMLElement>) => {
    if (gesture.current?.pointerId === event.pointerId) gesture.current = null;
  };
  const closeButton = <button type="button" data-ui="icon-action" aria-label={t("关闭 PDF")} title={t("关闭 PDF")} onClick={onClose}><X size={16} /></button>;
  const fallback = (message: string) => <div className="research-pdf-window-status"><p role="status">{message}</p>{closeButton}</div>;
  return <section ref={root} tabIndex={-1} className="research-pdf-window" role="dialog" aria-label={view.asset?.name || request.name}
    style={frame ? { left: frame.x, top: frame.y, width: frame.width, height: frame.height } : undefined}
    onPointerDown={event => {
      if (event.target instanceof Element && event.target.closest(".research-pdf-controls") && !event.target.closest("button, input, label, a")) begin(event, "move");
    }}
    onPointerMove={event => {
      const current = gesture.current;
      if (!current || current.pointerId !== event.pointerId) return;
      const dx = event.clientX - current.x, dy = event.clientY - current.y, bounds = aiFloatingBounds(root.current);
      setFrame(current.edge === "move"
        ? clampAiPanelFrame({ ...current.frame, x: current.frame.x + dx, y: current.frame.y + dy }, bounds)
        : resizeAiPanelFrame(current.frame, current.edge, dx, dy, bounds));
    }}
    onLostPointerCapture={finish} onPointerUp={finish} onPointerCancel={finish}
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <Suspense fallback={fallback(t("正在打开 PDF…"))}>
      {view.playbackUrl ? <ResearchPdfReader key={sequence} src={view.playbackUrl} name={view.asset?.name || request.name}
        referenceUrl={request.source.type === "asset" ? "webbench-asset:" + request.source.assetId : request.source.url}
        size={view.asset?.size} page={request.page} onClose={onClose} />
        : fallback(view.loading ? t("正在打开 PDF…") : localizeError(view.error) || t("附件未找到"))}
    </Suspense>
    {edges.map(edge => <button key={edge} type="button" className="research-pdf-window-resize" data-edge={edge} aria-label={t(edgeLabels[edge])}
      onPointerDown={event => begin(event, edge)} onKeyDown={event => {
        const dx = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
        const dy = event.key === "ArrowUp" ? -16 : event.key === "ArrowDown" ? 16 : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        setFrame(current => current && resizeAiPanelFrame(current, edge, dx, dy, aiFloatingBounds(root.current)));
      }} />)}
  </section>;
}
