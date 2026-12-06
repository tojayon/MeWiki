import type { AiConversationSummary } from "./conversations.ts";
import type { AiConversationStore } from "./conversationStore.ts";
import { restoreAiSessionSnapshot, type AiSession } from "./session.ts";

type Snapshot = { revision: string; session: AiSession };
export async function openDiskAiConversationStore(libraryId: string, recovery?: Storage): Promise<AiConversationStore> {
  const url = "/api/research-library/ai-conversations?library=" + encodeURIComponent(libraryId);
  const request = async <T>(operation: string, data?: object): Promise<T> => {
    const response = await fetch(url + "&operation=" + operation, data && {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Webbench-Request": "research-library" },
      body: JSON.stringify(data),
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
