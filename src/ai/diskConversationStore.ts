import type { AiConversationSummary } from "./conversations.ts";
import { reviewChanged, type ReviewReceipt } from "./externalReviewBatch.ts";
import type { AiConversationStore } from "./conversationStore.ts";
import { restoreAiSessionSnapshot, type AiSession } from "./session.ts";

type Snapshot = { revision: string; session: AiSession };
export async function openDiskAiConversationStore(libraryId: string, recovery?: Storage): Promise<AiConversationStore> {
  const url = "/api/research-library/ai-conversations?library=" + encodeURIComponent(libraryId);
  const request = async <T>(operation: string, data?: object): Promise<T> => {
    const body = data && JSON.stringify(data);
    // A full undo snapshot per change repeats most of a long note. Keep v1 on disk.
    const compressed = body && body.length >= 512 * 1024 && typeof CompressionStream !== 'undefined'
      ? await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))).blob() : undefined;
    const response = await fetch(url + "&operation=" + operation, data && {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Webbench-Request": "research-library",
        ...(compressed && { "Content-Encoding": "gzip" }) },
      body: compressed ?? body,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "本地 AI 对话存储不可用。");
    return result as T;
  };
  let active = await request<Snapshot>("open", {});
  const original = restoreAiSessionSnapshot(libraryId, active.session);
  if (!original) throw new Error("磁盘中的 AI 对话无法读取。");
  const key = "mewiki:ai-disk-recovery:" + encodeURIComponent(libraryId);
  let staged: AiSession | undefined;
  try {
    const copy = JSON.parse(recovery?.getItem(key) || "null") as Snapshot | null;
    if (copy?.revision === active.revision && copy.session.conversationId === original.conversationId) {
      staged = restoreAiSessionSnapshot(libraryId, copy.session) ?? undefined;
    }
  } catch { /* Recovering uncommitted browser input is optional. */ }
  let queue = Promise.resolve();
  const ordered = <T>(operation: () => Promise<T>) => {
    const pending = queue.then(operation);
    queue = pending.then(() => {}, () => {});
    return pending;
  };
  const updateRecovery = () => {
    try {
      if (!staged) recovery?.removeItem(key);
      else {
        const copy = JSON.stringify({ revision: active.revision, session: staged });
        if (copy.length <= 512 * 1024) recovery?.setItem(key, copy);
        else recovery?.removeItem(key);
      }
    } catch { /* Disk saving works independently of browser storage. */ }
  };
  return {
    session: staged ?? original,
    recovered: !!staged,
    list: () => request<AiConversationSummary[]>("list"),
    reviews: {
      read: selection => ordered(async () => {
        const activeId = active.session.conversationId;
        const items = selection.map(({ conversationId, revision }) => ({
          conversationId, revision: conversationId === activeId ? active.revision : revision,
        }));
        const rows = await request<Snapshot[]>("read-reviews", { activeId, revision: active.revision, items });
        if (rows.length !== items.length) throw new Error(reviewChanged);
        return rows.map(({ revision, session: value }, index) => {
          const session = restoreAiSessionSnapshot(libraryId, value);
          if (!session || session.conversationId !== items[index].conversationId || revision !== items[index].revision)
            throw new Error(reviewChanged);
          return { revision, session };
        });
      }),
      save: (snapshots, write) => ordered(async () => {
        const activeId = active.session.conversationId;
        const items = snapshots.map(({ revision, session }) => ({ revision, session, conversationId: session.conversationId }));
        const transaction = crypto.randomUUID();
        let receipt: ReviewReceipt;
        try {
          receipt = await request<ReviewReceipt>("save-reviews", { activeId, revision: active.revision, items, transaction, write });
        } catch (error) {
          // A connection may drop after the server has committed. Query the receipt, never resend the write.
          const confirmed = await request<ReviewReceipt | null>("review-receipt", { transaction }).catch(() => null);
          if (!confirmed) throw error;
          receipt = confirmed;
        }
        const { revisions } = receipt;
        if (!Array.isArray(revisions) || revisions.length !== snapshots.length ||
            (write && (receipt.saved?.directory !== write.directory || !receipt.saved?.revision))) throw new Error(reviewChanged);
        const index = items.findIndex(item => item.conversationId === activeId);
        if (index >= 0) {
          active = { revision: revisions[index], session: items[index].session };
          staged = undefined;
          updateRecovery();
        }
        return receipt;
      }),
    },
    stage: value => { staged = value; updateRecovery(); },
    save: current => ordered(async () => {
      active = await request<Snapshot>("save", { current, revision: active.revision });
      if (staged === current) staged = undefined;
      updateRecovery();
    }),
    activate: (current, target) => ordered(async () => {
      active = await request<Snapshot>("activate", { current, target, revision: active.revision });
      staged = undefined;
      updateRecovery();
      return active.session;
    }),
  };
}
