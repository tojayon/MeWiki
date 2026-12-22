import { afterEach, describe, expect, it, vi } from "vitest";
import { closeReadingPane, createReadingPanes, detachReadingPane, openReadingPane, readingPanesInView, setPaneTabs, splitReadingPane, synchronizeReadingPanes } from "./researchReadingPanes.ts";
import { loadReadingPanes, READING_PANES_STORAGE_KEY, saveReadingPanes } from "./researchReadingPanesStorage.ts";

function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}
const chain = () => openReadingPane(
  openReadingPane(createReadingPanes("a"), "primary", "b", "pane-b", "b-result", { blockId: "a-body", linkIndex: 1 }),
  "pane-b", "c", "pane-c", undefined, { blockId: "b-body", linkIndex: 0 },
);

describe("阅读面板会话保存", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("remembers both sides across launches while keeping each open window's own layout", () => {
    vi.stubGlobal("localStorage", memoryStorage());
    const windowA = memoryStorage(), windowB = memoryStorage();
    const state = splitReadingPane(chain(), { id: "left", noteId: "d", blockId: "formula" }, "left");
    const other = splitReadingPane(state, { id: "right", noteId: "e" }, "right");
    saveReadingPanes(state, "browser", windowA, "standalone:A");
    expect(loadReadingPanes("a", "browser", windowB, "standalone:A")).toEqual(state);
    saveReadingPanes(other, "browser", windowB, "standalone:A");
    expect(loadReadingPanes("a", "browser", windowA, "standalone:A")).toEqual(state);
    expect(loadReadingPanes("a", "browser", memoryStorage(), "standalone:A")).toEqual(other);
    for (const key of ["embedded:A", "standalone:B"]) {
      expect(loadReadingPanes("a", "browser", windowA, key)).toEqual(createReadingPanes("a"));
    }
  });

  it("uses the legacy session on upgrade and writes location metadata without lookup text", () => {
    const storage = memoryStorage(), persistent = memoryStorage();
    vi.stubGlobal("localStorage", persistent);
    saveReadingPanes(chain(), "directory", storage);
    expect(loadReadingPanes("a", "directory", storage, "standalone:A")).toEqual(chain());
    const atom = { blockId: "b-body", kind: "tab" as const, childId: "tab-b", title: "private title", parentTitles: ["private tab"] };
    const state = openReadingPane(createReadingPanes("a"), "primary", "b", "pane-b", atom.blockId, undefined, atom);
    saveReadingPanes(state, "directory", storage, "standalone:A");
    expect(persistent.getItem(READING_PANES_STORAGE_KEY + ":workspace:standalone:A")).not.toContain("private");
    expect(loadReadingPanes("a", "directory", memoryStorage(), "standalone:A").panes[1].atom)
      .toEqual({ blockId: "b-body", kind: "tab", childId: "tab-b" });
  });

  it("handles blocked session or durable storage independently and preserves an intentionally closed layout", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    vi.stubGlobal("localStorage", memoryStorage());
    const closed = closeReadingPane(chain(), "primary");
    saveReadingPanes(closed, "browser", blocked, "A");
    expect(loadReadingPanes("a", "browser", blocked, "A")).toEqual(closed);
    vi.stubGlobal("localStorage", blocked);
    const storage = memoryStorage();
    saveReadingPanes(chain(), "browser", storage, "A");
    expect(loadReadingPanes("a", "browser", storage, "A")).toEqual(chain());
  });

  it("restores pane order, active pane, formula target and source relationships", () => {
    const storage = memoryStorage();
    const state = chain();
    saveReadingPanes(state, "library-a", storage);
    expect(loadReadingPanes("a", "library-a", storage)).toEqual(state);
  });

  it("restores multiple tabs within one screen and ignores invalid screen positions", () => {
    const storage = memoryStorage();
    const state = setPaneTabs(chain(), "pane-b", [
      { id: "pane-b", noteId: "b", blockId: "b-result" },
      { id: "b-extra", noteId: "d" },
    ], "b-extra");
    saveReadingPanes(state, "library-a", storage);
    const restored = loadReadingPanes("a", "library-a", storage);
    expect(restored).toEqual(state);
    expect(readingPanesInView(restored).find(pane => pane.id === "pane-b")).toMatchObject({
      noteId: "d", tabId: "b-extra", background: [{ id: "pane-b", noteId: "b", blockId: "b-result" }],
    });
    for (const displayOrder of [["pane-b", "pane-b", "primary"], ["primary", "pane-b", "unknown"], ["primary"]]) {
      saveReadingPanes({ ...state, displayOrder }, "library-a", storage);
      const layout = loadReadingPanes("a", "library-a", storage);
      expect(layout.displayOrder).toBeUndefined();
      expect(layout.panes).toEqual(state.panes);
    }
  });



  it("keeps detached branches and intentionally closed layouts across reloads", () => {
    const storage = memoryStorage();
    const detached = detachReadingPane(chain(), "pane-b");
    saveReadingPanes(detached, "library-a", storage);
    expect(closeReadingPane(loadReadingPanes("a", "library-a", storage), "primary").panes.map(pane => pane.noteId)).toEqual(["b", "c"]);
    const closed = closeReadingPane(chain(), "primary");
    saveReadingPanes(closed, "library-a", storage);
    expect(loadReadingPanes("a", "library-a", storage)).toEqual(closed);
  });

  it("isolates library layouts and falls back to the current note without a saved session", () => {
    const storage = memoryStorage();
    saveReadingPanes(chain(), "library-a", storage);
    expect(loadReadingPanes("a", "library-b", storage)).toEqual(createReadingPanes("a"));
    saveReadingPanes(createReadingPanes("d"), "library-b", storage);
    expect(loadReadingPanes("a", "library-a", storage)).toEqual(chain());
    expect(loadReadingPanes("d", "library-b", storage)).toEqual(createReadingPanes("d"));
  });

  it("safely prunes missing notes after the library has loaded while preserving independent panes", () => {
    const storage = memoryStorage();
    const state = detachReadingPane(chain(), "pane-c");
    saveReadingPanes(state, "library-a", storage);
    expect(synchronizeReadingPanes(loadReadingPanes("a", "library-a", storage), "a", new Set(["a", "c"])).panes.map(pane => pane.noteId)).toEqual(["a", "c"]);
  });

  it("recovers from invalid data and unavailable storage without blocking reading", () => {
    const storage = memoryStorage();
    for (const raw of ["{", "null", JSON.stringify({ version: 99, reading: chain() }), JSON.stringify({ version: 1, reading: { ...chain(), panes: [{ id: "primary", noteId: "a", parentId: "primary" }] } }),
      JSON.stringify({ version: 1, reading: { ...chain(), panes: [...chain().panes, chain().panes[1]] } })]) {
      storage.setItem(READING_PANES_STORAGE_KEY + ":library-a", raw);
      expect(loadReadingPanes("a", "library-a", storage)).toEqual(createReadingPanes("a"));
    }
    const unavailable = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    expect(loadReadingPanes("a", "library-a", unavailable)).toEqual(createReadingPanes("a"));
    expect(() => saveReadingPanes(chain(), "library-a", unavailable)).not.toThrow();
  });

  it("rejects a forged layout putting a child and parent on opposite sides of the primary", () => {
    const storage = memoryStorage();
    const invalid = chain();
    invalid.panes.at(-1)!.beforePrimary = true;
    saveReadingPanes(invalid, "library-a", storage);
    expect(loadReadingPanes("a", "library-a", storage)).toEqual(createReadingPanes("a"));
  });

  it("uses the first remaining pane when the saved active pane no longer exists", () => {
    const storage = memoryStorage();
    saveReadingPanes({ ...chain(), activeId: "missing" }, "library-a", storage);
    expect(loadReadingPanes("a", "library-a", storage).activeId).toBe("primary");
  });
});
