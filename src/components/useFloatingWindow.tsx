import { useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { t } from "../i18n/locale.ts";
import { aiFloatingBounds, clampAiPanelFrame, resizeAiPanelFrame, type AiPanelBounds, type AiPanelFrame, type AiResizeEdge } from "./aiFloatingPanelLayout.ts";
import "./FloatingWindow.css";

const edges = ["n", "e", "s", "w", "ne", "nw", "se", "sw"] as const;
const edgeLabels = {
  n: "调整上边框", e: "调整右边框", s: "调整下边框", w: "调整左边框",
  ne: "调整右上角", nw: "调整左上角", se: "调整右下角", sw: "调整左下角",
} as const;

export function useFloatingWindow(initial: (bounds: AiPanelBounds) => AiPanelFrame, boundary?: RefObject<HTMLElement | null>) {
  const [frame, setFrame] = useState<AiPanelFrame | null>(null);
  const gesture = useRef<{ pointerId: number; edge: AiResizeEdge | "move"; x: number; y: number; frame: AiPanelFrame } | null>(null);
  useLayoutEffect(() => {
    const fit = () => {
      const bounds = aiFloatingBounds(boundary?.current ?? null);
      setFrame(current => clampAiPanelFrame(current ?? initial(bounds), bounds));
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
  }, [initial, boundary]);

  const begin = (event: PointerEvent<HTMLElement>, edge: AiResizeEdge | "move") => {
    if (!frame || gesture.current || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { pointerId: event.pointerId, edge, x: event.clientX, y: event.clientY, frame };
  };
  const finish = (event: PointerEvent<HTMLElement>) => {
    if (gesture.current?.pointerId === event.pointerId) gesture.current = null;
  };
  const windowProps = {
    style: frame ? { left: frame.x, top: frame.y, width: frame.width, height: frame.height } : undefined,
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const current = gesture.current;
      if (!current || current.pointerId !== event.pointerId) return;
      const dx = event.clientX - current.x, dy = event.clientY - current.y, bounds = aiFloatingBounds(boundary?.current ?? null);
      setFrame(current.edge === "move"
        ? clampAiPanelFrame({ ...current.frame, x: current.frame.x + dx, y: current.frame.y + dy }, bounds)
        : resizeAiPanelFrame(current.frame, current.edge, dx, dy, bounds));
    },
    onLostPointerCapture: finish, onPointerUp: finish, onPointerCancel: finish,
  };
  const handles = edges.map(edge => <button key={edge} type="button" className="research-window-resize" data-edge={edge} aria-label={t(edgeLabels[edge])}
      onPointerDown={event => begin(event, edge)} onKeyDown={event => {
        const dx = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
        const dy = event.key === "ArrowUp" ? -16 : event.key === "ArrowDown" ? 16 : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        setFrame(current => current && resizeAiPanelFrame(current, edge, dx, dy, aiFloatingBounds(boundary?.current ?? null)));
      }} />);
  return { windowProps, handles, beginMove: (event: PointerEvent<HTMLElement>) => begin(event, "move") };
}
