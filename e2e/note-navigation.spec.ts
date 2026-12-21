import { expect, test } from "@playwright/test";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";

test.beforeEach(async ({ page }) => {
  const state = createNotebookFixture();
  state.view = "notes";
  state.open = true;
  state.activeNoteId = "fixture-results";
  const note = state.notes.find(item => item.id === "fixture-definition")!;
  note.library = "foundation";
  note.blocks = [...Array.from({ length: 36 }, (_, i) => ({ id: "line-" + i, type: "paragraph" as const, text: "段落 " + i })), { id: "tabs", type: "examples", tabs: [
    { id: "tab-a", title: "说明", blocks: [{ id: "description", type: "paragraph", text: "第一页" }] },
    { id: "tab-b", title: "推导", blocks: [{ id: "nested:formula", type: "formula", tex: "x=1" }] },
  ] }];
  await page.addInitScript(state => {
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
    localStorage.setItem("mewiki:workspace:standalone:library", "entry-preference");
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async (value: string) => sessionStorage.setItem("copied-link", value),
    } });
  }, state);
  page.on("pageerror", error => { throw error; });
});

test("opens a nested block, copies both addresses and opens a research note without changing the default library", async ({ page, baseURL }) => {
  const target = baseURL + "/?library=default&note=fixture-definition";
  const blockLink = target + "&block=nested%3Aformula";
  await page.goto(blockLink);
  await expect(page.getByRole("tab", { name: "推导", exact: true })).toHaveAttribute("aria-selected", "true");
  const block = page.locator('[data-block-id="nested:formula"]');
  await expect(block).toBeFocused();
  await expect(block).toBeInViewport();
  await expect(page.locator("input.research-note-title").first()).toHaveValue("关系定义");
  await block.locator(":scope > .research-block-insert > button").click();
  await page.getByRole("button", { name: "复制内容块链接" }).click();
  const copied = () => page.evaluate(() => sessionStorage.getItem("copied-link"));
  await expect.poll(copied).toBe(blockLink);
  await page.getByRole("button", { name: "更多笔记功能", exact: true }).click();
  await page.getByRole("menuitem", { name: "复制笔记链接", exact: true }).click();
  await expect.poll(copied).toBe(target);
  await page.goto("/?library=default&note=fixture-application");
  await expect(page.locator("input.research-note-title").first()).toHaveValue("关系应用");
  expect(await page.evaluate(() => localStorage.getItem("mewiki:workspace:standalone:library"))).toBe("entry-preference");
});

test("rejects missing, deleted or cross-note targets before rendering any fallback note", async ({ page }) => {
  for (const [query, error] of [
    ["note=fixture-definition", "笔记链接不完整"],
    ["library=unknown&note=fixture-definition", "指定的资料库不存在"],
    ["library=default&note=unknown", "指定资料库中没有此笔记"],
    ["library=default&note=fixture-results&block=nested%3Aformula", "找不到指定内容块"],
  ]) {
    await page.goto("/?" + query);
    await expect(page.getByRole("alert")).toContainText(error);
    await expect(page.getByTestId("research-notebook")).toHaveCount(0);
  }
  await page.getByRole("button", { name: "返回入口资料库" }).click();
  await expect(page.locator("input.research-note-title").first()).toHaveValue("结果记录");
});
