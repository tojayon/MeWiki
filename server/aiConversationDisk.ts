import path from "node:path";
import { readFile, rm } from "node:fs/promises";
import { aiConversationHasContent, aiConversationTitle, identifyAiConversation, touchAiConversation, type AiConversationSummary } from "../src/ai/conversations.ts";
import { createAiSession, restoreAiSessionSnapshot, type AiSession } from "../src/ai/session.ts";

type Entry = AiConversationSummary & { revision: string; hasContent: boolean };
type Index = { activeId: string; entries: Entry[] };
const unreadable = "磁盘中的 AI 对话无法读取。";
const conflict = "这段 AI 对话已在另一个窗口更新。请先复制当前内容，再重新打开对话。";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function diskAiConversations(directory: string, libraryId: string, operation: string,
  input: Record<string, unknown>, write: (filename: string, content: string) => Promise<void>) {
  const indexFile = path.join(directory, "index.json");
  const filename = (revision: string) => path.join(directory, revision + ".json");
  const validate = (value: unknown): AiSession => {
    const session = restoreAiSessionSnapshot(libraryId, value);
    if (!session?.conversationId || !uuid.test(session.conversationId)) throw new Error(unreadable);
    return value as AiSession;
  };
  let index: Index | undefined;
  try {
    index = JSON.parse(await readFile(indexFile, "utf8")) as Index;
    if (!index || !Array.isArray(index.entries) || !index.entries.every(entry => entry && entry.libraryId === libraryId &&
      uuid.test(entry.revision) && typeof entry.conversationId === "string")) throw new Error(unreadable);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(unreadable);
  }
  const active = index?.entries.find(entry => entry.conversationId === index?.activeId);
  const load = async (entry: Entry) => {
    try {
      const value = validate(JSON.parse(await readFile(filename(entry.revision), "utf8")));
      if (value.conversationId !== entry.conversationId) throw new Error(unreadable);
      return value;
    } catch { throw new Error(unreadable); }
  };
  if (operation === "list") return (index?.entries ?? []).filter(entry => entry.hasContent)
    .map(({ libraryId, conversationId, conversationTitle, updatedAt }) => ({ libraryId, conversationId, conversationTitle, updatedAt }));
  if (operation === "open" && active) return { revision: active.revision, session: await load(active) };
  if (index && !active) throw new Error(unreadable);

  const entries = new Map(index?.entries.map(entry => [entry.conversationId, entry]));
  const garbage: string[] = [];
  const store = async (session: AiSession) => {
    const revision = crypto.randomUUID(), id = session.conversationId!;
    const previous = entries.get(id);
    if (previous) garbage.push(previous.revision);
    await write(filename(revision), JSON.stringify(session));
    entries.set(id, { libraryId, conversationId: id, revision, updatedAt: session.updatedAt,
      conversationTitle: aiConversationTitle(session), hasContent: aiConversationHasContent(session) });
    return { revision, session };
  };
  let value: AiSession;
  if (operation === "archive") {
    value = validate(input.session);
    if (entries.has(value.conversationId)) throw new Error(conflict);
    const saved = await store(value);
    await write(indexFile, JSON.stringify({ activeId: index?.activeId ?? value.conversationId, entries: [...entries.values()] }));
    return saved;
  }
  if (operation === "open") value = identifyAiConversation(createAiSession(libraryId));
  else {
    const current = validate(input.current);
    if (!active || active.revision !== input.revision || active.conversationId !== current.conversationId) throw new Error(conflict);
    value = current;
    if (operation === "activate") {
      if (typeof input.target === "string") {
        const target = entries.get(input.target);
        if (!target) throw new Error(unreadable);
        value = touchAiConversation(restoreAiSessionSnapshot(libraryId, await load(target))!);
      } else {
        value = validate(input.target);
        if (value.conversationId !== current.conversationId && entries.has(value.conversationId)) throw new Error(conflict);
      }
      if (value.conversationId !== current.conversationId) {
        if (aiConversationHasContent(current)) await store(current);
        else { entries.delete(active.conversationId); garbage.push(active.revision); }
      } else if (typeof input.target === "string") value = current;
    }
  }
  const saved = await store(value);
  await write(indexFile, JSON.stringify({ activeId: value.conversationId, entries: [...entries.values()] }));
  await Promise.all(garbage.map(revision => rm(filename(revision), { force: true }).catch(() => {})));
  return saved;
}
