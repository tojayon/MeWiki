import { expect, test, type Page } from "@playwright/test";
import { defaultCalloutAppearance } from "../src/domain/researchCallout.ts";
import { createResearchNote, type ResearchNotebookState } from "../src/domain/researchNotebook.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";

async function openWorkspace(page: Page, includeTabs = false) {
  const paragraphs = Array.from({ length: 80 }, (_, index) => ({
    type: "paragraph" as const, id: "body-" + index,
    text: "**推导过程**：第 " + index + " 步验证 $x^2 + y^2 = z^2$，保留原始的计算条件与结论。",
  }));
  const note = { ...createResearchNote("长篇推导"), id: "settings-note", library: "research" as const, blocks: [
    ...(includeTabs ? [{ id: "settings-tabs", type: "examples" as const, title: "验证方法",
      tabs: [{ id: "first", title: "方法一", blocks: [{ id: "first-body", type: "paragraph" as const, text: "验证过程" }] }] }] : []),
    { id: "settings-callout", type: "callout" as const, title: "定理", text: "", appearance: defaultCalloutAppearance,
      blocks: paragraphs.slice(0, 16) },
    ...paragraphs.slice(16),
  ] };
  const other = { ...createResearchNote("其他笔记"), id: "settings-other", library: "research" as const };
  const state = { ...createNotebookFixture(), notes: [note, other], view: "notes" as const, activeNoteId: note.id, open: true };
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: {
    libraries: [{ id: "default", name: "默认资料库", directory: null }], contextDefaults: {},
  } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.addInitScript(snapshot => {
    if (!localStorage.getItem("mewiki:research-notebook")) localStorage.setItem("mewiki:research-notebook", JSON.stringify(snapshot));
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
    localStorage.setItem("mewiki:research-notebook-sidebar-collapsed", "false");
    localStorage.setItem("mewiki:research-notebook-outline-collapsed", "true");
  }, state);
  await page.goto("/?page=research-notebook");
}

async function pauseDraftClock(page: Page) {
  const now = new Date();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.getTime() + 1000));
}

function cachedBlock(page: Page, id: string) {
  return page.evaluate(blockId => {
    const state: ResearchNotebookState = JSON.parse(localStorage.getItem("mewiki:research-notebook")!);
    return state.notes.find(note => note.id === "settings-note")!.blocks.find(block => block.id === blockId);
  }, id);
}

test("previews a burst of setting changes locally and keeps the last changes across navigation", async ({ page }) => {
  await openWorkspace(page);
  const callout = page.locator('[data-block-id="settings-callout"]');
  await callout.getByText("定理", { exact: true }).click();
  await callout.getByRole("button", { name: "Callout 设置", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Callout 设置", exact: true });
  const counts = await settings.evaluate(async panel => {
    const text = panel.querySelector<HTMLInputElement>('input[aria-label="标签文字"]')!;
    const color = panel.querySelector<HTMLInputElement>('input[type="color"][aria-label="标签背景色"]')!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const stringify = JSON.stringify;
    const save = Storage.prototype.setItem;
    let fullComparisons = 0, cacheWrites = 0;
    // Count whole-note work, without imposing a wall-clock threshold on slower CI machines.
    JSON.stringify = new Proxy(stringify, {
      apply(target, context, args) {
        if (Array.isArray(args[0]) && args[0][0]?.id === "settings-callout") fullComparisons++;
        return Reflect.apply(target, context, args);
      },
    });
    Storage.prototype.setItem = function (key, value) {
      if (key === "mewiki:research-notebook") cacheWrites++;
      return save.call(this, key, value);
    };
    try {
      const start = performance.now();
      for (const field of [text, color]) {
        field.focus();
        for (let index = 1; index <= 12; index++) {
          set.call(field, field === text ? "定理" + index : "#1234" + String(index).padStart(2, "0"));
          field.dispatchEvent(new Event("input", { bubbles: true }));
          // Let the framework process each discrete event, with no idle pause between edits.
          await Promise.resolve();
        }
      }
      return { fullComparisons, cacheWrites, elapsedMs: Math.round(performance.now() - start) };
    } finally {
      JSON.stringify = stringify;
      Storage.prototype.setItem = save;
    }
  });
  console.log("Callout burst (12 text + 12 color events)", counts);
  const label = callout.locator(".research-callout-label").first();
  await expect(label).toHaveText("定理12");
  await expect(label).toHaveCSS("background-color", "rgb(18, 52, 18)");
  await settings.getByRole("textbox", { name: "副标题", exact: true }).fill("最后一次输入");
  const sidebar = page.locator("#research-notebook-sidebar");
  await sidebar.getByRole("button", { name: "其他笔记", exact: true }).click();
  await expect(page.getByLabel("笔记标题", { exact: true })).toHaveValue("其他笔记");
  await page.reload();
  await sidebar.getByRole("button", { name: "长篇推导", exact: true }).click();
  await expect(label).toHaveText("定理12");
  await expect(label).toHaveCSS("background-color", "rgb(18, 52, 18)");
  await expect(callout.locator(".research-callout-subtitle")).toHaveText("最后一次输入");
  expect(counts.fullComparisons).toBeLessThanOrEqual(4);
  expect(counts.cacheWrites).toBeLessThanOrEqual(2);
});

test("previews tab colors without saving intermediate values and commits the final HEX edit on Escape", async ({ page }) => {
  await openWorkspace(page, true);
  const tabs = page.locator('[data-block-id="settings-tabs"]');
  await tabs.getByText("验证方法", { exact: true }).click();
  await tabs.getByRole("button", { name: "标签页设置", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "标签页设置", exact: true });
  await expect(panel).toBeVisible();
  await pauseDraftClock(page);
  const original = await cachedBlock(page, "settings-tabs");
  await panel.locator('input[type="color"][aria-label="内容背景色"]').evaluate(async input => {
    input.focus();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    for (let index = 1; index <= 12; index++) {
      set.call(input, "#3456" + String(index).padStart(2, "0"));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
    }
  });
  await expect(tabs.locator(".research-examples")).toHaveCSS("background-color", "rgb(52, 86, 18)");
  expect(await cachedBlock(page, "settings-tabs")).toEqual(original);
  const hex = panel.getByRole("textbox", { name: "边框颜色 HEX", exact: true });
  await hex.fill("#aabbcc");
  await hex.press("Escape");
  await expect(panel).toBeHidden();
  expect(await cachedBlock(page, "settings-tabs")).toMatchObject({
    appearance: { backgroundColor: "#345612", borderColor: "#aabbcc" },
  });
  await expect(tabs.locator(".research-examples")).toHaveCSS("border-top-color", "rgb(170, 187, 204)");
});

test("Ctrl+S commits pending Callout fields immediately and idle edits save after 400 ms", async ({ page }) => {
  await openWorkspace(page);
  const callout = page.locator('[data-block-id="settings-callout"]');
  await callout.getByText("定理", { exact: true }).click();
  await callout.getByRole("button", { name: "Callout 设置", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Callout 设置", exact: true });
  await expect(panel).toBeVisible();
  await pauseDraftClock(page);
  const title = panel.getByRole("textbox", { name: "标签文字", exact: true });
  await title.fill("保存中的定理");
  await panel.locator('input[type="color"][aria-label="标签背景色"]').fill("#135790");
  await panel.getByRole("textbox", { name: "边框颜色 HEX", exact: true }).fill("#abcdef");
  expect(await cachedBlock(page, "settings-callout")).toMatchObject({ title: "定理" });
  await page.keyboard.press("Control+s");
  expect(await cachedBlock(page, "settings-callout")).toMatchObject({
    title: "保存中的定理", appearance: { labelBackground: "#135790", borderColor: "#abcdef" },
  });
  await expect(panel).toBeVisible();
  await title.fill("继续编辑");
  await page.clock.runFor(399);
  expect(await cachedBlock(page, "settings-callout")).toMatchObject({ title: "保存中的定理" });
  await page.clock.runFor(1);
  expect(await cachedBlock(page, "settings-callout")).toMatchObject({
    title: "继续编辑", appearance: { labelBackground: "#135790" },
  });
});

test("retains a focused setting and uncommitted text on immediate reload", async ({ page }) => {
  await openWorkspace(page);
  const callout = page.locator('[data-block-id="settings-callout"]');
  await callout.getByText("定理", { exact: true }).click();
  await callout.getByRole("button", { name: "Callout 设置", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Callout 设置", exact: true });
  await panel.getByRole("textbox", { name: "副标题", exact: true }).fill("刷新前输入");
  await panel.getByRole("spinbutton", { name: "边框粗细", exact: true }).fill("3.5");
  await page.reload();
  await expect(callout.locator(".research-callout-subtitle")).toHaveText("刷新前输入");
  await expect(callout.locator(".research-callout-border rect").first()).toHaveAttribute("stroke-width", "3.5");
});
