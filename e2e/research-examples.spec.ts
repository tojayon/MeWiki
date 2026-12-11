import { expect, test } from "@playwright/test";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { createResearchNote } from "../src/domain/researchNotebook.ts";

test("keeps the tab switcher anchored while tab content changes height", async ({ page }) => {
  const state = createNotebookFixture();
  state.notes = [{
    ...createResearchNote("标签锚点"),
    id: "tab-anchor-note",
    blocks: [
      { id: "intro", type: "paragraph", text: "标签页前的正文。" },
      { id: "tabs", type: "examples", title: "标签页", tabs: [
        { id: "short", title: "短内容", blocks: [{ id: "short-text", type: "paragraph" as const, text: "短内容。" }] },
        { id: "long", title: "长内容", blocks: Array.from({ length: 12 }, (_, index) => ({ id: `long-${index}`, type: "paragraph" as const, text: `长标签页内容 ${index + 1}。` })) },
      ] },
    ],
  }];
  state.activeNoteId = "tab-anchor-note";
  state.view = "notes";
  state.open = true;
  await page.addInitScript(value => {
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(value));
    localStorage.setItem("mewiki:research-notebook-mode", "read");
    localStorage.setItem("mewiki:research-notebook-outline-collapsed", "true");
  }, state);
  await page.goto("/");

  const notebook = page.getByTestId("research-notebook");
  const block = notebook.locator('[data-block-id="tabs"]');
  const scroll = notebook.locator(".research-note-scroll");
  const tabs = block.getByRole("tablist", { name: "标签切换", exact: true });
  await scroll.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const before = await tabs.boundingBox();
  await block.getByRole("tab", { name: "长内容", exact: true }).click();
  const after = await tabs.boundingBox();
  expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);
  await expect(block.locator(".research-example-body")).toContainText("长标签页内容 12。");
});
