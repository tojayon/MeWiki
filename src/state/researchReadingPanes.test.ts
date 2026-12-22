import { describe, expect, it } from "vitest";
import {
  closeReadingPane, createReadingPanes, detachReadingPane, openReadingPane, readingPanesInView, readingTabs, setPaneTabs,
  mergeIntoPrimary, selectReadingPrimary, splitReadingPane, synchronizeReadingPanes, type ResearchReadingPanes,
} from "./researchReadingPanes.ts";

const chain = () => openReadingPane(openReadingPane(createReadingPanes("a"), "primary", "b", "pane-b"), "pane-b", "c", "pane-c");
const visualOrder = (state: ResearchReadingPanes) => readingPanesInView(state).map(pane => pane.id);

describe("分屏中的标签页管理", () => {
  it("keeps other tabs in both panes when moving one tab", () => {
    const tabs = setPaneTabs(createReadingPanes("a"), "primary", [
      { id: "a-tab", noteId: "a" }, { id: "b-tab", noteId: "b" },
    ], "a-tab");
    const split = splitReadingPane(tabs, { id: "right", noteId: "c" }, "right");
    const right = setPaneTabs(split, "right", [
      { id: "c-tab", noteId: "c" }, { id: "d-tab", noteId: "d" },
    ], "c-tab");
    const source = setPaneTabs(right, "primary", readingTabs(right.panes[0]).filter(tab => tab.id !== "b-tab"), "a-tab");
    const destination = setPaneTabs(source, "right", [...readingTabs(source.panes.find(pane => pane.id === "right")!), { id: "b-tab", noteId: "b" }], "b-tab");

    expect(readingTabs(destination.panes.find(pane => pane.id === "primary")!)).toEqual([{ id: "a-tab", noteId: "a" }]);
    expect(readingTabs(destination.panes.find(pane => pane.id === "right")!)).toEqual([
      { id: "b-tab", noteId: "b" }, { id: "c-tab", noteId: "c" }, { id: "d-tab", noteId: "d" },
    ]);
    expect(destination.activeId).toBe("right");
  });

  it("removes an empty secondary pane and promotes a multi-tab pane without losing tabs", () => {
    const state = splitReadingPane(createReadingPanes("a"), { id: "right", noteId: "b" }, "right");
    const multi = setPaneTabs(state, "right", [
      { id: "b-tab", noteId: "b" }, { id: "c-tab", noteId: "c" },
    ], "c-tab");
    const promoted = mergeIntoPrimary(multi, "right");
    expect(promoted.primaryNoteId).toBe("c");
    expect(readingTabs(promoted.panes[0]!)).toEqual([
      { id: "c-tab", noteId: "c" }, { id: "b-tab", noteId: "b" },
    ]);
    expect(readingPanesInView(promoted).map(pane => pane.id)).toContain("primary");
  });
});



describe("标签页独立分屏", () => {
  const first = { id: "left", noteId: "a", blockId: "a-formula" };
  const second = { id: "right", noteId: "d" };
  it("places independent copies at either outer edge without displacing the primary or replacing its references", () => {
    const state = splitReadingPane(splitReadingPane(chain(), first, "left"), second, "right");
    expect(state.panes[0].id).toBe("primary");
    expect(state.activeId).toBe(second.id);
    expect(state.panes.at(-1)).toMatchObject({ ...first, parentId: null });
    expect(visualOrder(state)).toEqual(["left", "primary", "pane-b", "pane-c", "right"]);
    const moved = splitReadingPane(state, second, "left");
    expect(visualOrder(moved)).toEqual(["right", "left", "primary", "pane-b", "pane-c"]);
    expect(visualOrder(selectReadingPrimary(moved, "new"))).toEqual(["right", "left", "primary"]);
    expect(visualOrder(closeReadingPane(state, "primary"))).toEqual(["left", "primary"]);
  });

  it("detaches an existing pane, keeps its target and moves the entire referenced branch", () => {
    const source = { blockId: "source", linkIndex: 1 };
    const parent = openReadingPane(createReadingPanes("a"), "primary", "b", "pane-b", "b-block", source);
    const state = openReadingPane(parent, "pane-b", "c", "pane-c", undefined, source);
    const moved = splitReadingPane(state, { id: "pane-b", noteId: "b" }, "left");
    expect(moved.activeId).toBe("pane-b");
    expect(visualOrder(moved)).toEqual(["pane-b", "pane-c", "primary"]);
    expect(moved.panes[1]).toMatchObject({ parentId: null, blockId: "b-block" });
    expect(moved.panes[1].source).toBeUndefined();
    expect(moved.panes[2]).toMatchObject({ parentId: "pane-b", source });
    const reopened = openReadingPane(moved, "pane-b", "d", "pane-d");
    expect(visualOrder(reopened)).toEqual(["pane-b", "pane-d", "primary"]);
    const promoted = closeReadingPane(reopened, "primary");
    expect(promoted.primaryNoteId).toBe("b");
    expect(visualOrder(promoted)).toEqual(["primary", "pane-d"]);
    expect(promoted.panes[1].parentId).toBe("primary");
    expect(visualOrder(splitReadingPane(moved, moved.panes[1], "right"))).toEqual(["primary", "pane-b", "pane-c"]);
    expect(visualOrder(closeReadingPane(moved, "pane-b"))).toEqual(["primary"]);
  });

  it("does not move the primary itself or reopen a closed layout", () => {
    const state = chain();
    expect(splitReadingPane(state, state.panes[0], "left")).toBe(state);
    const closed = closeReadingPane(state, "primary");
    expect(splitReadingPane(closed, first, "right")).toBe(closed);
  });
});

describe("分屏阅读链", () => {
  it("opens consecutive panes and reuses only a source's direct target", () => {
    const state = chain();
    expect(state.panes.map(pane => pane.noteId)).toEqual(["a", "b", "c"]);
    expect(openReadingPane(state, "primary", "b", "duplicate").panes).toEqual(state.panes);
    const returned = openReadingPane(state, "pane-c", "a", "cycle", "a-result", { blockId: "c-reference", linkIndex: 0 });
    expect(returned.panes.map(pane => pane.noteId)).toEqual(["a", "b", "c", "a"]);
    expect(returned.panes[3]).toMatchObject({ id: "cycle", parentId: "pane-c", blockId: "a-result", source: { blockId: "c-reference", linkIndex: 0 } });
    expect(returned.activeId).toBe("cycle");
    expect(openReadingPane(returned, "pane-c", "a", "duplicate").panes).toEqual(returned.panes);
    expect(closeReadingPane(returned, "cycle").panes).toEqual(state.panes);
  });
  it("tracks the actual reference when reopening a target and removes it on detach", () => {
    const first = { blockId: "a-intro", linkIndex: 0 };
    const second = { blockId: "a-details", linkIndex: 1 };
    const opened = openReadingPane(createReadingPanes("a"), "primary", "b", "pane-b", undefined, first);
    expect(opened.panes[1].source).toEqual(first);
    const reopened = openReadingPane(opened, "primary", "b", "duplicate", undefined, second);
    expect(reopened.panes).toHaveLength(2);
    expect(reopened.panes[1]).toMatchObject({ id: "pane-b", source: second });
    expect(openReadingPane(reopened, "pane-b", "a", "cycle").panes.map(pane => pane.noteId)).toEqual(["a", "b", "a"]);
    expect(detachReadingPane(reopened, "pane-b").panes[1].source).toBeUndefined();
  });
  it("keeps pane identity separate from note identity in mutual and self references", () => {
    const first = openReadingPane(createReadingPanes("a"), "primary", "a", "self");
    expect(first.panes.map(pane => pane.noteId)).toEqual(["a", "a"]);
    expect(first.panes[1].parentId).toBe("primary");
    const state = openReadingPane(openReadingPane(first, "self", "b", "pane-b"), "pane-b", "a", "return-a");
    expect(state.panes.map(pane => pane.noteId)).toEqual(["a", "a", "b", "a"]);
    expect(closeReadingPane(state, "self").panes).toEqual(createReadingPanes("a").panes);
    expect(openReadingPane(state, "missing", "c", "unused")).toBe(state);
  });
  it("closes a source and its attached descendants", () => {
    expect(closeReadingPane(chain(), "pane-b").panes.map(pane => pane.noteId)).toEqual(["a"]);
    expect(closeReadingPane(chain(), "primary").panes).toEqual([]);
  });
  it("keeps a detached pane and its own descendants when the source closes", () => {
    const state = detachReadingPane(chain(), "pane-b");
    const closed = closeReadingPane(state, "primary");
    expect(closed.panes.map(pane => pane.noteId)).toEqual(["b", "c"]);
    expect(closed.panes[0]).toMatchObject({ id: "primary", parentId: null });
    expect(closed.panes[1].parentId).toBe("primary");
    expect(closed.primaryNoteId).toBe("b");
  });
  it("replaces attached branches while retaining independently detached panes", () => {
    const state = detachReadingPane(chain(), "pane-c");
    const changed = openReadingPane(state, "primary", "d", "pane-d");
    expect(changed.panes.map(pane => pane.noteId)).toEqual(["a", "d", "c"]);
    expect(selectReadingPrimary(changed, "e").panes.map(pane => pane.noteId)).toEqual(["e", "c"]);
  });
  it("reopens a closed primary and removes a deleted source with its attached subtree", () => {
    const closed = closeReadingPane(chain(), "primary");
    expect(selectReadingPrimary(closed, "a").panes.map(pane => pane.noteId)).toEqual(["a"]);
    expect(synchronizeReadingPanes(chain(), "a", new Set(["a", "c"])).panes.map(pane => pane.noteId)).toEqual(["a"]);
  });
});
