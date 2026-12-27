import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { localizeError, t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import type { AiPanelBounds } from "./aiFloatingPanelLayout.ts";
import { useFloatingWindow } from "./useFloatingWindow.tsx";
import { useResearchMediaSource } from "./useResearchMediaSource.ts";
import { ResearchPdfWindowContext, type ResearchPdfRequest } from "./ResearchPdfWindowContext.ts";
import "./ResearchPdfWindow.css";

const ResearchPdfReader = lazy(() => import("./ResearchPdfReader.tsx"));

function pdfFrame(bounds: AiPanelBounds) {
  const width = Math.min(860, bounds.width * .58), height = bounds.height * .78;
  return { x: bounds.left + bounds.width - width - 24, y: bounds.top + 48, width, height };
}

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
  const { windowProps, handles, beginMove } = useFloatingWindow(pdfFrame, root);
  const view = useResearchMediaSource(request.source);
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, [sequence]);

  const closeButton = <button type="button" data-ui="icon-action" aria-label={t("关闭 PDF")} title={t("关闭 PDF")} onClick={onClose}><X size={16} /></button>;
  const fallback = (message: string) => <div className="research-pdf-window-status"><p role="status">{message}</p>{closeButton}</div>;
  return <section ref={root} tabIndex={-1} className="research-pdf-window" role="dialog" aria-label={view.asset?.name || request.name}
    {...windowProps}
    onPointerDown={event => {
      if (event.target instanceof Element && event.target.closest(".research-pdf-controls") && !event.target.closest("button, input, label, a")) beginMove(event);
    }}
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <Suspense fallback={fallback(t("正在打开 PDF…"))}>
      {view.playbackUrl ? <ResearchPdfReader key={sequence} src={view.playbackUrl} name={view.asset?.name || request.name}
        referenceUrl={request.source.type === "asset" ? "webbench-asset:" + request.source.assetId : request.source.url}
        size={view.asset?.size} page={request.page} onClose={onClose} />
        : fallback(view.loading ? t("正在打开 PDF…") : localizeError(view.error) || t("附件未找到"))}
    </Suspense>
    {handles}
  </section>;
}
