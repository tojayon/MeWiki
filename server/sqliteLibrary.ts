import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, rm, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ResearchNote,
  ResearchNotebookState,
} from "../src/domain/researchNotebook.ts";
import {
  noteCatalogEntry,
  type NoteCatalogEntry,
} from "../src/domain/researchNoteCatalog.ts";
import {
  researchNoteTargets,
  type ResearchNoteBacklink,
} from "../src/domain/researchNoteLinks.ts";
import { researchNoteSearchText } from "../src/domain/researchNoteOrganization.ts";
import {
  normalizeLiteratureEntry,
  literatureDoiKey,
} from "../src/domain/researchCitation.ts";
import {
  assertChangeSet,
  collections,
  entityId,
  libraryDelta,
  materializeHeaders,
  withCollections,
  type Collection,
  type Entity,
  type LibraryDelta,
  type LibraryStamp,
} from "../src/state/researchLibraryDelta.ts";
import {
  assertResearchLibraryNotebook,
  SQLITE_LIBRARY_FILENAME,
  type ResearchLibraryFile,
  type ResearchLibrarySummary,
} from "../src/state/researchLibraryFile.ts";
import { ResearchLibraryError, staleRevision } from "./researchLibraryError.ts";

const version = 1;
const applicationId = 0x4d655769;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const corrupt = () =>
  new ResearchLibraryError(
    "SQLite 资料库完整性校验失败，已暂停写入。请从备份恢复。",
    409,
  );
const dbPath = (directory: string) =>
  path.join(directory, SQLITE_LIBRARY_FILENAME);
const markerPath = (directory: string) =>
  path.join(directory, ".mewiki", "sqlite-v1");
const unsupported = () =>
  new ResearchLibraryError(
    "无法识别此 SQLite 资料库或版本不受支持，已停止写入。",
  );

type Head = LibraryStamp & { seq: number; summary: string; digest: string };
type Row = { kind: string; id: string; payload: string; digest: string };
type Snapshot = LibraryStamp & { notebook: ResearchNotebookState };
const rowHash = (kind: string, id: string, payload: string) =>
  hash(JSON.stringify([kind, id]) + payload);
function checked<T>(row: Row | undefined): T {
  if (!row || rowHash(row.kind, row.id, row.payload) !== row.digest)
    throw corrupt();
  return JSON.parse(row.payload) as T;
}
function checkedHead(head: Head | undefined) {
  if (
    !head ||
    hash(
      JSON.stringify([head.seq, head.revision, head.savedAt, head.summary]),
    ) !== head.digest
  )
    throw corrupt();
  return head;
}
const stamp = ({ revision, savedAt }: LibraryStamp): LibraryStamp => ({
  revision,
  savedAt,
});

export async function sqliteExists(directory: string) {
  try {
    const info = await lstat(dbPath(directory));
    if (!info.isFile() || info.isSymbolicLink()) throw unsupported();
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      try {
        await lstat(markerPath(directory));
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw cause;
      }
      throw new ResearchLibraryError(
        "缺少 mewiki.db，已停止读取旧副本。请恢复完整资料库目录。",
        409,
      );
    }
    throw error;
  }
}

// The database and its indexes are updated in a single transaction. Keep the default
// rollback journal so a cleanly closed directory can be copied without WAL sidecars.
function transaction<T>(db: DatabaseSync, write: boolean, operation: () => T) {
  db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function configure(db: DatabaseSync) {
  db.exec(
    "PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;",
  );
}

function initialize(db: DatabaseSync) {
  db.exec(`
    PRAGMA application_id=${applicationId};
    PRAGMA user_version=${version};
    CREATE TABLE revisions (
      seq INTEGER PRIMARY KEY, revision TEXT NOT NULL UNIQUE, savedAt TEXT NOT NULL,
      summary TEXT NOT NULL, digest TEXT NOT NULL
    ) STRICT;
    CREATE TABLE entities (
      kind TEXT NOT NULL, id TEXT NOT NULL, since INTEGER NOT NULL, until INTEGER,
      payload TEXT NOT NULL, digest TEXT NOT NULL,
      PRIMARY KEY(kind,id,since), CHECK(until IS NULL OR until>since)
    ) STRICT;
    CREATE UNIQUE INDEX current_entity ON entities(kind,id) WHERE until IS NULL;
    CREATE INDEX expired_entity ON entities(until) WHERE until IS NOT NULL;
    CREATE TABLE note_catalog (
      id TEXT PRIMARY KEY, metadata TEXT NOT NULL, digest TEXT NOT NULL, foundation INTEGER NOT NULL
    ) STRICT;
    CREATE VIRTUAL TABLE note_search USING fts5(text, tokenize='trigram');
    CREATE TABLE backlinks (
      source TEXT NOT NULL REFERENCES note_catalog(id) ON DELETE CASCADE,
      target TEXT NOT NULL, block TEXT NOT NULL, excerpt TEXT NOT NULL, PRIMARY KEY(target,source)
    ) STRICT;
    CREATE INDEX outgoing ON backlinks(source);
    CREATE TABLE doi_index (id TEXT PRIMARY KEY, doi TEXT NOT NULL UNIQUE) STRICT;
  `);
}

function current(db: DatabaseSync, baseRevision?: string) {
  const head = checkedHead(
    db.prepare("SELECT * FROM revisions ORDER BY seq DESC LIMIT 1").get() as
      Head | undefined,
  );
  if (
    baseRevision !== undefined &&
    (!baseRevision || head.revision !== baseRevision)
  )
    throw staleRevision();
  return head;
}

function readValue<T>(
  db: DatabaseSync,
  kind: string,
  id: string,
  seq: number,
): T {
  return checked<T>(
    db
      .prepare(
        "SELECT * FROM entities WHERE kind=? AND id=? AND since<=? AND (until IS NULL OR until>?)",
      )
      .get(kind, id, seq, seq) as Row | undefined,
  );
}

function ordered(db: DatabaseSync, kind: Collection, seq: number) {
  return readValue<string[]>(db, "order", kind, seq);
}

function readCollection(db: DatabaseSync, kind: Collection, seq: number) {
  const items = new Map<string, Entity>();
  const rows = db.prepare(
    "SELECT * FROM entities WHERE kind=? AND since<=? AND (until IS NULL OR until>?)",
  );
  for (const row of rows.iterate(kind, seq, seq)) {
    const item = checked<Entity>(row as Row);
    if (entityId(kind, item) !== row.id || items.has(row.id as string))
      throw corrupt();
    items.set(row.id as string, item);
  }
  const ids = ordered(db, kind, seq);
  if (ids.length !== items.size) throw corrupt();
  return ids.map((id) => {
    const value = items.get(id);
    if (!value) throw corrupt();
    items.delete(id);
    return value;
  });
}

function snapshot(db: DatabaseSync, head: Head): Snapshot {
  const settings = readValue<ResearchNotebookState>(db, "state", "", head.seq);
  const notebook = withCollections(settings, (kind) =>
    readCollection(db, kind, head.seq),
  );
  assertResearchLibraryNotebook(notebook);
  return { ...stamp(head), notebook };
}

function update(
  db: DatabaseSync,
  delta: LibraryDelta,
  prior: Head | undefined,
  next: LibraryStamp,
  limit: number,
) {
  const seq = (prior?.seq ?? 0) + 1;
  const prev =
    prior && readValue<ResearchNotebookState>(db, "state", "", prior.seq);
  const settings = delta?.settings ?? prev;
  if (!settings) throw corrupt();
  assertChangeSet(delta, settings);
  const retire = db.prepare(
    "UPDATE entities SET until=? WHERE kind=? AND id=? AND until IS NULL",
  );
  const insert = db.prepare(
    "INSERT INTO entities(kind,id,since,payload,digest) VALUES(?,?,?,?,?)",
  );
  const live = db.prepare(
    "SELECT * FROM entities WHERE kind=? AND id=? AND until IS NULL",
  );
  const put = (kind: string, id: string, value: unknown) => {
    const payload = JSON.stringify(value);
    const digest = rowHash(kind, id, payload);
    insert.run(kind, id, seq, payload, digest);
    const stored = live.get(kind, id);
    if (stored?.payload !== payload || stored.digest !== digest)
      throw corrupt();
  };
  const erase = (kind: string, id: string) => {
    checked(live.get(kind, id) as Row | undefined);
    if (retire.run(seq, kind, id).changes !== 1) throw corrupt();
  };
  if (delta.settings) {
    if (prior) erase("state", "");
    put("state", "", settings);
  }
  const forgetText = db.prepare(
    "DELETE FROM note_search WHERE rowid=(SELECT rowid FROM note_catalog WHERE id=?)",
  );
  const forgetNote = db.prepare("DELETE FROM note_catalog WHERE id=?");
  const addNote = db.prepare("INSERT INTO note_catalog VALUES(?,?,?,?)");
  const addText = db.prepare("INSERT INTO note_search(rowid,text) VALUES(?,?)");
  const addLink = db.prepare("INSERT INTO backlinks VALUES(?,?,?,?)");
  const forgetDoi = db.prepare("DELETE FROM doi_index WHERE id=?");
  const addDoi = db.prepare("INSERT INTO doi_index VALUES(?,?)");
  for (const kind of collections) {
    const change = delta.changes.find((item) => item.kind === kind);
    if (!change && prior) {
      if (
        (kind === "maps" ? !settings.theoryMaps : !settings[kind]) &&
        live.get("order", kind)?.payload !== "[]"
      )
        throw new ResearchLibraryError("资料库集合与设置不一致。");
      continue;
    }
    const remove = change?.remove ?? [];
    const values = change?.put ?? [];
    const ids = change?.order ?? (prior ? undefined : []);
    const expected = ids && new Set(prior ? ordered(db, kind, prior.seq) : []);
    const forget = (id: string) => {
      erase(kind, id);
      if (kind === "notes") {
        forgetText.run(id);
        forgetNote.run(id);
      }
      if (kind === "literature") forgetDoi.run(id);
    };
    for (const id of remove) {
      if (!expected?.delete(id))
        throw new ResearchLibraryError("删除条目时缺少正确的集合顺序。");
      forget(id);
    }
    for (const item of values) {
      const id = entityId(kind, item);
      if (id.includes("\0")) throw new ResearchLibraryError("资料库标识无效。");
      if (!expected || expected.has(id)) forget(id);
      expected?.add(id);
    }
    for (const item of values) {
      const id = entityId(kind, item);
      put(kind, id, item);
      if (kind === "notes") {
        const note = item as ResearchNote;
        const targets = researchNoteTargets(note);
        const metadata = JSON.stringify(noteCatalogEntry(note, targets.keys()));
        const index = addNote.run(
          id,
          metadata,
          rowHash("catalog", id, metadata),
          Number(note.library === "foundation"),
        );
        addText.run(
          index.lastInsertRowid,
          researchNoteSearchText(note).toLocaleLowerCase(),
        );
        for (const [target, link] of targets)
          addLink.run(id, target, link.blockId, link.excerpt);
      } else if (kind === "literature") {
        const doi = literatureDoiKey(normalizeLiteratureEntry(item).doi);
        if (doi) {
          if (db.prepare("SELECT 1 FROM doi_index WHERE doi=?").get(doi))
            throw new ResearchLibraryError("文献库包含重复 DOI。");
          addDoi.run(id, doi);
        }
      }
    }
    if (ids && expected) {
      if (
        ids.length !== expected.size ||
        ids.some((id) => !expected.has(id)) ||
        (ids.length &&
          (kind === "maps" ? !settings.theoryMaps : !settings[kind]))
      )
        throw new ResearchLibraryError("资料库顺序与内容不一致。");
      if (prior) erase("order", kind);
      put("order", kind, ids);
    }
  }
  // assertChangeSet checks only the changed notes. A settings-only removal
  // must not orphan unmodified notes (including deferred bodies).
  if (delta.settings && prev?.folders?.length) {
    const scopes = new Map(settings.folders?.map(folder => [folder.id, folder.library]));
    if (prev.folders.some(folder => scopes.get(folder.id) !== folder.library)) {
      for (const row of db.prepare("SELECT json_extract(metadata, '$.note.folderId') AS folderId, foundation FROM note_catalog").iterate()) {
        if (row.folderId !== null && scopes.get(String(row.folderId)) !== (row.foundation ? "foundation" : "research"))
          throw new ResearchLibraryError("笔记所属目录不存在或不在同一分区。");
      }
    }
  }
  const count = db.prepare(
    "SELECT count(*) AS n FROM entities WHERE kind=? AND until IS NULL",
  );
  const size = (kind: Collection) => Number(count.get(kind)!.n);
  const foundations = Number(
    db
      .prepare("SELECT count(*) AS n FROM note_catalog WHERE foundation=1")
      .get()!.n,
  );
  const summary = JSON.stringify({
    foundations,
    notes: size("notes") - foundations,
    symbols: size("symbols"),
    terms: size("terms"),
    maps: size("maps"),
    savedAt: next.savedAt,
  });
  const data = [seq, next.revision, next.savedAt, summary];
  db.prepare("INSERT INTO revisions VALUES(?,?,?,?,?)").run(
    ...data,
    hash(JSON.stringify(data)),
  );
  db.prepare("DELETE FROM entities WHERE until<=?").run(seq - limit);
  db.prepare("DELETE FROM revisions WHERE seq<?").run(seq - limit);
  return stamp(current(db, next.revision));
}

export async function createSqliteLibrary(
  directory: string,
  source: ResearchLibraryFile,
  recheck?: () => Promise<void>,
) {
  await mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.mewiki-${randomUUID()}.db.tmp`);
  const handle = await open(temporary, "wx", 0o600);
  await handle.close();
  try {
    const db = new DatabaseSync(path.toNamespacedPath(temporary));
    try {
      configure(db);
      transaction(db, true, () => {
        initialize(db);
        update(
          db,
          libraryDelta(undefined, source.notebook)!,
          undefined,
          source,
          30,
        );
      });
    } finally {
      db.close();
    }
    const verify = new DatabaseSync(path.toNamespacedPath(temporary), {
      readOnly: true,
    });
    try {
      configure(verify);
      if (
        verify.prepare("PRAGMA integrity_check").get()?.integrity_check !==
          "ok" ||
        !isDeepStrictEqual(
          snapshot(verify, current(verify, source.revision)).notebook,
          JSON.parse(JSON.stringify(source.notebook)),
        )
      )
        throw corrupt();
    } finally {
      verify.close();
    }
    await recheck?.();
    // Same-directory hard link publishes a closed, verified database without replacing any existing file.
    const mark = markerPath(directory);
    await mkdir(path.dirname(mark), { recursive: true });
    // Preflight the file system and publish the database before the permanent
    // guard. A process exit before publication must leave the JSON usable.
    const stagedMarker = temporary + ".marker";
    try {
      await writeFile(stagedMarker, source.revision, {
        flag: "wx",
        mode: 0o600,
      });
      try {
        await link(temporary, dbPath(directory));
      } catch (error) {
        if (
          ["ENOTSUP", "ENOSYS", "EXDEV", "EPERM", "EINVAL"].includes(
            (error as NodeJS.ErrnoException).code ?? "",
          )
        )
          throw new ResearchLibraryError(
            "当前目录无法安全创建 SQLite 资料库，请使用支持硬链接的本地目录。",
            409,
          );
        throw error;
      }
      await link(stagedMarker, mark);
    } finally {
      await rm(stagedMarker, { force: true }).catch(() => {});
    }
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

export function sqliteLibrary<T>(
  directory: string,
  write: boolean,
  operation: (db: SqliteLibrary) => T,
) {
  const db = new DatabaseSync(path.toNamespacedPath(dbPath(directory)), {
    readOnly: !write,
  });
  try {
    configure(db);
    return transaction(db, write, () => {
      if (
        db.prepare("PRAGMA application_id").get()?.application_id !==
          applicationId ||
        db.prepare("PRAGMA user_version").get()?.user_version !== version
      )
        throw unsupported();
      return operation(new SqliteLibrary(db));
    });
  } finally {
    db.close();
  }
}

export class SqliteLibrary {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
  }
  head() {
    return stamp(current(this.db));
  }
  summary() {
    return JSON.parse(current(this.db).summary) as ResearchLibrarySummary;
  }
  read(revision?: string) {
    const head =
      revision === undefined
        ? current(this.db)
        : (this.db
            .prepare("SELECT * FROM revisions WHERE revision=?")
            .get(revision) as Head | undefined);
    if (!head) throw new ResearchLibraryError("历史版本已过期或不存在。", 404);
    return snapshot(this.db, checkedHead(head));
  }
  save(baseRevision: string, delta: LibraryDelta, limit: number, revision: string = randomUUID()) {
    const head = current(this.db, baseRevision);
    const changes = materializeHeaders(delta, (id) =>
      readValue<ResearchNote>(this.db, "notes", id, head.seq),
    );
    return update(
      this.db,
      changes,
      head,
      { revision, savedAt: new Date().toISOString() },
      limit,
    );
  }
  replace(
    baseRevision: string,
    notebook: ResearchNotebookState,
    limit: number,
  ) {
    const prior = snapshot(this.db, current(this.db, baseRevision));
    assertResearchLibraryNotebook(notebook);
    return this.save(
      baseRevision,
      libraryDelta(prior.notebook, notebook) ?? { changes: [] },
      limit,
    );
  }
  history() {
    return this.db
      .prepare("SELECT * FROM revisions ORDER BY seq DESC LIMIT -1 OFFSET 1")
      .all()
      .map((row) => {
        const entry = checkedHead(row as unknown as Head);
        return {
          ...(JSON.parse(entry.summary) as ResearchLibrarySummary),
          filename: "sqlite-" + entry.revision + ".webbench.json",
        };
      });
  }
  notes(revision: string, ids: string[]) {
    const row = this.db
      .prepare("SELECT * FROM revisions WHERE revision=?")
      .get(revision) as Head | undefined;
    if (!row) throw new ResearchLibraryError("历史版本已过期或不存在。", 404);
    const head = checkedHead(row);
    if (
      !Array.isArray(ids) ||
      ids.length > 256 ||
      ids.some((id) => typeof id !== "string" || !id)
    )
      throw new ResearchLibraryError("笔记请求无效。");
    const notes = ids.map((id) => {
      const note = readValue<ResearchNote>(this.db, "notes", id, head.seq);
      if (note.id !== id) throw corrupt();
      return note;
    });
    return { ...stamp(head), notes };
  }
  outline() {
    const head = current(this.db);
    const settings = readValue<ResearchNotebookState>(
      this.db,
      "state",
      "",
      head.seq,
    );
    const metadata = new Map<string, NoteCatalogEntry>();
    for (const row of this.db
      .prepare("SELECT id,metadata,digest FROM note_catalog")
      .iterate()) {
      const id = row.id as string;
      const payload = row.metadata as string;
      if (rowHash("catalog", id, payload) !== row.digest) throw corrupt();
      metadata.set(id, JSON.parse(payload));
    }
    const notes = ordered(this.db, "notes", head.seq).map((id) => {
      const note = metadata.get(id);
      if (!note || note.note.id !== id) throw corrupt();
      return note;
    });
    if (
      metadata.size !== notes.length ||
      new Set(notes.map((item) => item.note.id)).size !== notes.length
    )
      throw corrupt();
    const state = withCollections(settings, (kind) =>
      kind === "notes" ? [] : readCollection(this.db, kind, head.seq),
    );
    return { ...stamp(head), state, notes };
  }
  search(revision: string, text: string) {
    current(this.db, revision);
    if (typeof text !== "string" || text.length > 4096 || text.includes("\0"))
      throw new ResearchLibraryError("搜索内容无效。");
    const query = text.trim().toLocaleLowerCase();
    const table =
      "SELECT id FROM note_search JOIN note_catalog ON note_catalog.rowid=note_search.rowid WHERE ";
    const matches =
      Array.from(query).length >= 3
        ? this.db
            .prepare(table + "note_search MATCH ? AND instr(text,?)>0")
            .all('"' + query.replaceAll('"', '""') + '"', query)
        : this.db.prepare(table + "instr(text,?)>0").all(query);
    return matches.map((item) => item.id as string);
  }
  backlinks(revision: string, target: string) {
    current(this.db, revision);
    if (typeof target !== "string" || !target)
      throw new ResearchLibraryError("笔记标识无效。");
    return this.db
      .prepare(
        "SELECT source AS noteId, block AS blockId, excerpt FROM backlinks WHERE target=?",
      )
      .all(target) as unknown as ResearchNoteBacklink[];
  }
}
