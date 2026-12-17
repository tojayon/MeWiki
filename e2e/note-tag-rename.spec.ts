import { expect, test, type Page } from "@playwright/test";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { createResearchNote } from "../src/domain/researchNotebook.ts";

async function openWorkspace(page: Page) {
  const state = createNotebookFixture();
  const tags = [
    ["模型/调度", "待复核"],
    ["模型/调度/队列", "其他/调度"],
    ["模型/状态", "模型/调度器"],
  ];
  state.notes = (["research", "foundation"] as const).flatMap(library =>
    tags.map((labels, index) => ({
      ...createResearchNote((library === "research" ? "记录" : "理论") + index),
      id: library + index, library, tags: labels,
    })),
  );
  state.open = true;
  state.view = "notes";
  state.activeNoteId = "research0";
  state.librarySelections = { research: "research0", foundation: "foundation0" };
  await page.addInitScript(initial => {
    const key = "mewiki:research-notebook";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(initial));
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook-sidebar-collapsed", "false");
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
  }, state);
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({
    json: { libraries: [{ id: "default", name: "默认资料库", directory: null }], contextDefaults: {} },
  }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.goto("/");
  await expect(page.getByLabel("笔记标题", { exact: true })).toHaveValue("记录0");
}

for (const { tab, library, other, title } of [
  { tab: "研究记录", library: "research", other: "foundation", title: "记录" },
  { tab: "基础理论", library: "foundation", other: "research", title: "理论" },
]) {
  test("renames a filtered tag branch only in " + tab + " and keeps it after reload", async ({ page }) => {
    await openWorkspace(page);
    await page.getByRole("tab", { name: tab, exact: true }).click();
    const sidebar = page.locator("#research-notebook-sidebar");
    const search = sidebar.getByLabel("搜索研究笔记", { exact: true });
    await search.fill(title + "0");
    await expect(sidebar.getByRole("button", { name: title + "1", exact: true })).toBeHidden();
    const folder = sidebar.locator(".research-note-folder").filter({ hasText: /^调度$/ });
    await folder.click({ button: "right" });
    const dialog = page.getByRole("dialog", { name: "重命名标签", exact: true });
    const input = dialog.getByLabel("新标签名称", { exact: true });
    await expect(dialog).toContainText("2 篇笔记");
    await expect(input).toHaveValue("调度");
    await input.fill("状态");
    await expect(dialog.getByRole("button", { name: /保存|确认|^重命名$/ })).toBeDisabled();
    await input.fill("临时名称");
    await input.press("Escape");
    await expect(dialog).toBeHidden();
    await folder.press("F2");
    await expect(input).toHaveValue("调度");
    await input.fill("排程");
    await input.press("Enter");
    await expect(dialog).toBeHidden();
    await search.fill("");
    const renamed = sidebar.getByRole("button", { name: /^(展开|收起)标签 模型\/排程\/队列$/ });
    await expect(renamed).toBeVisible();
    await page.reload();
    await page.getByRole("tab", { name: tab, exact: true }).click();
    await expect(renamed).toBeVisible();
    const saved = await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem("mewiki:research-notebook")!);
      return Object.fromEntries(state.notes.map((note: { id: string; tags: string[] }) => [note.id, note.tags]));
    });
    expect(saved[library + "0"]).toEqual(["模型/排程", "待复核"]);
    expect(saved[library + "1"]).toEqual(["模型/排程/队列", "其他/调度"]);
    expect(saved[library + "2"]).toEqual(["模型/状态", "模型/调度器"]);
    expect(saved[other + "0"]).toEqual(["模型/调度", "待复核"]);
    expect(saved[other + "1"]).toEqual(["模型/调度/队列", "其他/调度"]);
  });
}

test("renames from the pencil with a nested tag filter and keeps that filter selected", async ({ page }) => {
  await openWorkspace(page);
  const sidebar = page.locator("#research-notebook-sidebar");
  await sidebar.getByRole("button", { name: "筛选研究笔记", exact: true }).click();
  await page.getByLabel("筛选层级标签", { exact: true }).selectOption("模型/调度/队列");
  await page.keyboard.press("Escape");
  const parent = sidebar.locator('[data-tag-path="模型"] > .research-note-folder');
  await parent.hover();
  await sidebar.getByRole("button", { name: "重命名标签 模型", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "重命名标签" });
  await expect(dialog).toContainText("3 篇笔记");
  await dialog.getByLabel("新标签名称").fill("控制模型");
  await dialog.getByRole("button", { name: "保存标签名称" }).click();
  await expect(sidebar.locator(".research-note-active-filter")).toContainText("控制模型/调度/队列");
  await expect(sidebar.locator('[data-note-id="research1"]')).toBeVisible();
});
