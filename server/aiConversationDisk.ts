import path from "node:path";
import { externalSubmission, isReviewSummary, legacyReviewDate, reviewChanged, reviewStatus, summarizeExternalReview, type ReviewReceipt } from "../src/ai/externalReviewBatch.ts";
import { readFile, rm } from "node:fs/promises";
import { aiConversationHasContent, aiConversationTitle, identifyAiConversation, touchAiConversation, type AiConversationSummary } from "../src/ai/conversations.ts";
import { createAiSession, externalReviewProblem, restoreAiSessionSnapshot, type AiSession } from "../src/ai/session.ts";

type Entry = AiConversationSummary & { revision: string; hasContent: boolean };
type Receipt = { transaction: string; revisions: string[]; stamp?: { revision: string; savedAt: string } };
type Index = { activeId: string; entries: Entry[]; receipt?: Receipt;
  pending?: { receipt: Receipt; replacements: Entry[] } };
export interface ReviewCommit {
  contains(revision: string): Promise<boolean>;
  save(stamp: NonNullable<Receipt["stamp"]>): Promise<void>;
  receipt(stamp: NonNullable<Receipt["stamp"]>): Promise<ReviewReceipt["saved"]>;
}
const unreadable = "磁盘中的 AI 对话无法读取。";
const conflict = "这段 AI 对话已在另一个窗口更新。请先复制当前内容，再重新打开对话。";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function diskAiConversations(directory: string, libraryId: string, operation: string,
  input: Record<string, unknown>, write: (filename: string, content: string) => Promise<void>, commit?: ReviewCommit) {
  const indexFile = path.join(directory, "index.json");
  const filename = (revision: string) => path.join(directory, revision + ".json");
  const validate = (value: unknown, submitted = false): AiSession => {
    const session = restoreAiSessionSnapshot(libraryId, value);
    if (!session?.conversationId || !uuid.test(session.conversationId)) {
      if (submitted) throw new Error(externalReviewProblem(libraryId, value as AiSession) ?? "送审失败，conversationId 无效。");
      throw new Error(unreadable);
    }
    // Keep the raw session (including an in-progress status) and normalize the optional review metadata.
    const raw = value as AiSession;
    return raw.externalReview === undefined ? raw : { ...raw, externalReview: session.externalReview };
  };
  let index: Index | undefined;
  try {
    index = JSON.parse(await readFile(indexFile, "utf8")) as Index;
    if (!index || !Array.isArray(index.entries) || !index.entries.every(entry => entry && entry.libraryId === libraryId &&
      uuid.test(entry.revision) && typeof entry.conversationId === "string")) throw new Error(unreadable);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(unreadable);
  }
  // A staged index points to both versions. Only the library's durable revision can publish it.
  const finish = async (previous: Index, committed: boolean) => {
    const { pending, ...original } = previous;
    const replacements = new Map(pending!.replacements.map(item => [item.conversationId, item]));
    const entries = original.entries.map(item => replacements.get(item.conversationId) ?? item);
    const resolved = committed ? { ...original, entries, receipt: pending!.receipt } : original;
    await write(indexFile, JSON.stringify(resolved));
    const unused = committed ? original.entries.filter(item => replacements.has(item.conversationId)) : pending!.replacements;
    await Promise.all(unused.map(({ revision }) => rm(filename(revision), { force: true }).catch(() => {})));
    return resolved;
  };
  if (index?.pending) {
    const { receipt, replacements } = index.pending;
    if (!commit || !receipt?.stamp || !uuid.test(receipt.stamp.revision) || !uuid.test(receipt.transaction) ||
        !Array.isArray(replacements) || !replacements.length || replacements.some(entry => !entry || entry.libraryId !== libraryId ||
          !uuid.test(entry.revision) || !index!.entries.some(current => current.conversationId === entry.conversationId) ||
          index!.entries.some(current => current.revision === entry.revision))) throw new Error(unreadable);
    index = await finish(index, await commit.contains(receipt.stamp.revision));
  }
  if (operation === "review-receipt") {
    const receipt = index?.receipt;
    if (!receipt || receipt.transaction !== input.transaction || !receipt.revisions.every(revision =>
      index!.entries.some(item => item.revision === revision))) return null;
    return { revisions: receipt.revisions, ...(receipt.stamp && commit ? { saved: await commit.receipt(receipt.stamp) } : {}) };
  }
  const active = index?.entries.find(entry => entry.conversationId === index?.activeId);
  const load = async (entry: Entry) => {
    try {
      const value = validate(JSON.parse(await readFile(filename(entry.revision), "utf8")));
      if (value.conversationId !== entry.conversationId) throw new Error(unreadable);
      return value;
    } catch { throw new Error(unreadable); }
  };
  if (operation === "list") {
    const summaries: AiConversationSummary[] = [];
    let indexed = false;
    for (const entry of index?.entries ?? []) {
      if (!entry.hasContent) continue;
      const { libraryId, conversationId, conversationTitle, updatedAt } = entry;
      // Only older MCP records lack a target index. Read each one once, without changing its revision.
      if (entry.review ? !isReviewSummary(entry.review) : legacyReviewDate(conversationTitle)) {
        delete entry.review;
        try {
          entry.review = summarizeExternalReview(await load(entry));
          indexed = true;
        } catch { /* Keep an unreadable conversation available for individual recovery. */ }
      }
      summaries.push({ libraryId, conversationId, conversationTitle, updatedAt,
        ...(entry.review ? { review: entry.review, reviewRevision: entry.revision } : {}) });
    }
    if (indexed) await write(indexFile, JSON.stringify(index));
    return summaries;
  }
  if (operation === "open" && active) return { revision: active.revision, session: await load(active) };
  if (index && !active) throw new Error(unreadable);

  const entries = new Map(index?.entries.map(entry => [entry.conversationId, entry]));
  const pendingExternal = async (id: unknown) => {
    const entry = typeof id === "string" && entries.get(id);
    if (!entry || !entry.review) throw new Error("未找到指定的待审批次。");
    const session = await load(entry);
    const review = externalSubmission(session);
    if (!session.externalReview || session.status === "running" || session.externalReview.events?.length ||
      !review?.proposals.length || review.proposals.some(item => reviewStatus(session, item.id) !== "pending"))
      throw new Error("该批次已经处理，请在版本记录中核对。");
    return { revision: entry.revision, session, ids: review.proposals.map(item => item.id) };
  };
  if (operation === "resume-external") {
    const { revision, session } = await pendingExternal(input.conversationId);
    return { revision, session };
  }
  const garbage: string[] = [];
  const store = async (session: AiSession) => {
    const revision = crypto.randomUUID(), id = session.conversationId!;
    const previous = entries.get(id);
    if (previous) garbage.push(previous.revision);
    await write(filename(revision), JSON.stringify(session));
    entries.set(id, { libraryId, conversationId: id, revision, updatedAt: session.updatedAt,
      conversationTitle: aiConversationTitle(session), hasContent: aiConversationHasContent(session), review: summarizeExternalReview(session) });
    return { revision, session };
  };
  if (operation === "read-reviews" || operation === "save-reviews") {
    if (!active || input.activeId !== active.conversationId || input.revision !== active.revision ||
        !Array.isArray(input.items) || !input.items.length) throw new Error(reviewChanged);
    const seen = new Set<string>();
    const selected = input.items.map(item => {
      const entry = entries.get(item?.conversationId);
      if (!entry || seen.has(entry.conversationId!) || entry.revision !== item.revision ||
          !(isReviewSummary(entry.review) || legacyReviewDate(entry.conversationTitle))) throw new Error(reviewChanged);
      seen.add(entry.conversationId!);
      return entry;
    });
    if (operation === "read-reviews") {
      const result = [];
      for (const entry of selected) result.push({ revision: entry.revision, session: await load(entry) });
      return result;
    }
    const sessions = input.items.map((item, i) => {
      const session = validate(item.session, true);
      if (session.conversationId !== selected[i].conversationId || !summarizeExternalReview(session)) throw new Error(reviewChanged);
      return session;
    });
    const transaction = input.transaction;
    if (transaction !== undefined && (typeof transaction !== "string" || !uuid.test(transaction))) throw new Error(reviewChanged);
    if (input.write !== undefined && (!transaction || !commit)) throw new Error(reviewChanged);
    const revisions: string[] = [];
    const stamp = input.write !== undefined ? { revision: crypto.randomUUID(), savedAt: new Date().toISOString() } : undefined;
    const receipt = { transaction: transaction as string, revisions, stamp };
    let staged: Index | undefined;
    try {
      for (const session of sessions) revisions.push((await store(session)).revision);
      if (stamp) {
        staged = { ...index!, pending: { receipt, replacements: selected.map(item => entries.get(item.conversationId)!) } };
        await write(indexFile, JSON.stringify(staged));
      } else {
        await write(indexFile, JSON.stringify({ activeId: active.conversationId, entries: [...entries.values()],
          ...(transaction ? { receipt } : {}) }));
      }
    } catch (error) {
      await Promise.all(revisions.map(revision => rm(filename(revision), { force: true }).catch(() => {})));
      throw error;
    }
    if (stamp && staged && commit) {
      try { await commit.save(stamp); }
      catch (error) {
        if (!await commit.contains(stamp.revision)) {
          await finish(staged, false);
          throw error;
        }
      }
      await finish(staged, true);
      return { revisions, saved: await commit.receipt(stamp) };
    }
    await Promise.all(garbage.map(revision => rm(filename(revision), { force: true }).catch(() => {})));
    return transaction ? { revisions } : revisions;
  }
  let value: AiSession;
  if (operation === "archive") {
    value = validate(input.session, true);
    if (entries.has(value.conversationId)) throw new Error(conflict);
    if (input.replaces !== undefined) {
      const target = input.replaces as { conversationId?: string; revision?: string };
      if (!target?.conversationId || value.externalReview?.replaces !== target.conversationId) throw new Error(reviewChanged);
      const { revision, session, ids } = await pendingExternal(target.conversationId);
      if (revision !== target.revision) throw new Error(reviewChanged);
      const at = new Date().toISOString();
      // Both versions become visible in the same atomic index write. Preserve any active chat.
      await store({ ...session, rejectedIds: [...new Set([...(session.rejectedIds ?? []), ...ids])],
        externalReview: { ...session.externalReview!, events: ids.map(proposalId => ({
          proposalId, action: "archive" as const, group: value.conversationId!, at,
        })) } });
    }
    const saved = await store(value);
    await write(indexFile, JSON.stringify({ activeId: index?.activeId ?? value.conversationId, entries: [...entries.values()] }));
    await Promise.all(garbage.map(revision => rm(filename(revision), { force: true }).catch(() => {})));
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
