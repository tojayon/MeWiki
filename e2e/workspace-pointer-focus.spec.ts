import { expect, test, type Locator } from "@playwright/test";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";

test("the first pointer press on a resize handle leaves its keyboard focus indicator off", async ({ page }) => {
  const note = { ...createResearchNote("焦点验收"), blocks: [{
    id: "focus-flow", type: "flow", title: "流程",
    steps: [{ id: "a", title: "采样", text: "第一步" }, { id: "b", title: "复核", text: "第二步" }],
    layout: [{ direction: "rows" }, { stepId: "a" }, { stepId: "b" }], edges: [],
  }] };
  await page.addInitScript(state => {
    if (!localStorage.getItem("mewiki:research-notebook")) localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
  }, { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id });
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  const checkFocus = async (handle: Locator, horizontal = false) => {
    await expect(handle).toBeVisible();
    const box = (await handle.boundingBox())!;
    await page.mouse.click(box.x + box.width * (horizontal ? 0.7 : 0.5), box.y + box.height * (horizontal ? 0.5 : 0.25));
    await expect(handle).toBeFocused();
    await expect.poll(() => handle.evaluate(element => element.matches(":focus-visible"))).toBe(false);
    await expect(handle).toHaveCSS("outline-style", "none");
    await page.keyboard.press("Tab");
    await expect(handle).not.toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(handle).toBeFocused();
    await expect.poll(() => handle.evaluate(element => element.matches(":focus-visible"))).toBe(true);
  };

  await checkFocus(notebook.locator('[data-flow-step="a"] [data-flow-resize="top"]'), true);
  await page.reload();
  await checkFocus(notebook.getByRole("separator", { name: "调整上下分块大小" }), true);
  await page.reload();
  await checkFocus(notebook.getByRole("separator", { name: "调整左侧栏宽度" }));
});

test("pressing the floating assistant controls does not show a keyboard outline", async ({ page }) => {
  await page.goto("/");
  const press = async (button: Locator) => {
    await button.hover();
    await page.mouse.down();
    try {
      await expect(button).toBeFocused();
      await expect.poll(() => button.evaluate(element => element.matches(":focus-visible"))).toBe(false);
    } finally {
      await page.mouse.up();
    }
  };

  await press(page.getByTestId("mewiki-ai-launcher"));
  const panel = page.getByTestId("mewiki-ai-workspace");
  await expect(panel).toBeVisible();
  await press(panel.getByRole("button", { name: "移动AI 面板" }));
});
