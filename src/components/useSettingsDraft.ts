import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LibraryWorkspaceContext } from "../state/LibraryWorkspaceContext.ts";

/**
 * Preview only the edited fields here. Other fields (e.g. nested blocks or
 * asynchronously loaded metadata) always come from the latest saved model.
 */
export function useSettingsDraft<T extends object>(
  source: T,
  onPatch: (patch: Partial<T>) => void,
  identity: string,
) {
  const controller = useContext(LibraryWorkspaceContext)?.session.controller;
  const commit = useRef(onPatch);
  const [draft, setDraft] = useState<Partial<T> | null>(null);
  const pending = useRef<Partial<T> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const detach = useRef<(() => void) | undefined>(undefined);

  const flush = useCallback(() => {
    const patch = pending.current;
    if (!patch) return;
    pending.current = null;
    window.clearTimeout(timer.current);
    detach.current?.();
    detach.current = undefined;
    setDraft(null);
    commit.current(patch);
  }, []);

  // Flush to the previous owner before installing the next owner's callback.
  useLayoutEffect(() => flush, [controller, identity, flush]);
  useLayoutEffect(() => { commit.current = onPatch; }, [onPatch]);

  const edit = useCallback((patch: Partial<T>) => {
    if (!pending.current) {
      const active = document.activeElement;
      const scope = active?.closest("[popover], [data-research-settings]") ?? active;
      const leave = (event: Event) => {
        if (scope === document.body || !(event.target instanceof Node) || !scope?.contains(event.target)) flush();
      };
      const unregister = controller?.registerSettingsDraft(flush);
      window.addEventListener("pointerdown", leave, true);
      window.addEventListener("focusin", leave, true);
      detach.current = () => {
        unregister?.();
        window.removeEventListener("pointerdown", leave, true);
        window.removeEventListener("focusin", leave, true);
      };
    }
    pending.current = { ...pending.current, ...patch };
    setDraft(pending.current);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 400);
  }, [controller, flush]);

  const preview = useMemo(() => draft ? { ...source, ...draft } : source, [source, draft]);
  return [preview, edit, flush] as const;
}
