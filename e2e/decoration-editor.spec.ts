import { expect, test } from "@playwright/test";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { enableNotebookEditing } from "./helpers/researchNotebook.ts";

test("搜索修饰块，使用键盘取消和调整最小留白，控件不挤占正文", async ({ page }) => {
  const note = createResearchNote("修饰块测试");
  note.blocks = [{ id: "start", type: "paragraph", text: "上文" }, { id: "end", type: "paragraph", text: "下文" }];
  const snapshot = { ...createNotebookFixture(), open: true, view: "notes", activeNoteId: note.id, notes: [note] };
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.addInitScript(initial => {
    if (!localStorage.getItem("mewiki:research-notebook")) localStorage.setItem("mewiki:research-notebook", JSON.stringify(initial));
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
    localStorage.setItem("mewiki:research-notebook-sidebar-collapsed", "true");
  }, snapshot);
  await page.goto("/?page=research-notebook");
  const panel = page.getByTestId("research-notebook");
  await enableNotebookEditing(panel);
  const start = panel.locator('[data-block-id="start"]');
  await start.hover();
  await start.getByRole("button", { name: "内容块操作" }).click();
  await page.getByRole("button", { name: "下方插入" }).click();
  const picker = page.getByRole("dialog", { name: "插入笔记内容" });
  await picker.getByRole("textbox", { name: "搜索插入内容" }).fill("修饰块");
  await expect(picker.getByRole("button", { name: "分页符" })).toBeVisible();
  await picker.getByRole("button", { name: "空白块" }).click();

  const spacer = panel.locator('[data-decoration-kind="spacer"]');
  const input = spacer.getByRole("spinbutton", { name: "空白块高度（像素）" });
  const grip = spacer.getByRole("slider", { name: "拖动调整空白块高度" });
  await expect(input).toHaveValue("48");
  await input.fill("100");
  await input.press("Escape");
  await expect(input).toHaveValue("48");
  await input.fill("8");
  await input.press("Enter");
  await start.hover();
  await expect(spacer).toHaveCSS("height", "8px");
  await expect(grip).toHaveCSS("pointer-events", "none");
  await spacer.hover();
  await expect(grip).toHaveCSS("pointer-events", "auto");
  await grip.press("Shift+ArrowUp");
  await expect(input).toHaveValue("18");
  await grip.press("Home");
  await grip.press("ArrowDown");
  await expect(input).toHaveValue("8");
  await expect(spacer).toHaveCSS("height", "8px");
});
