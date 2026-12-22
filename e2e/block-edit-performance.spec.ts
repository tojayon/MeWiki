import { expect, test, type Page } from "@playwright/test";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import type { ResearchNotebookBlock } from "../src/domain/researchNotebook.ts";

declare global {
  interface Window {
    blockPaintTime?: Promise<number>;
  }
}

const noteId = "block-performance-note";
const rounds = 5;

const profiles = ["text", "formula", "links", "mixed", "formula-blocks", "mixed-1000", "mixed-2000"] as const;
type Profile = typeof profiles[number];

function benchmarkBlocks(kind: Profile): ResearchNotebookBlock[] {
  const count = kind === "mixed-1000" ? 1000 : kind === "mixed-2000" ? 2000 : 160;
  return Array.from({ length: count }, (_, index): ResearchNotebookBlock => {
    const id = `${kind}-${index}`;
    if (kind === "formula-blocks") {
      if (index < rounds) return { id, type: "paragraph", text: `推导步骤 ${index}` };
      const entryId = "example-matrix", bindings = { x2: String(index) };
      const source = (index - rounds) % 2
        ? { noteId, formulaId: `${kind}-${index - 1}`, outputId: `output-${index - 1}` }
        : undefined;
      return {
        id, type: "formula", tex: "", caption: `矩阵 ${index}`,
        parts: [{ type: "symbol", entryId, bindings, source }],
        outputs: source ? undefined : [{ id: `output-${index}`, entryId, bindings }],
      };
    }
    if (kind === "formula") return { id, type: "paragraph", text: `第 ${index} 步，核对 ${Array.from({ length: 4 }, (_, item) => `$\\frac{x_{${index % 9}}^2 + y_{${item}}^2}{z + 1} = \\alpha_{i} + \\sqrt{n}$`).join("；")} 与边界条件。` };
    if (kind === "links") return { id, type: "paragraph", text: `第 ${index} 步参考 ${Array.from({ length: 4 }, (_, item) => `[来源${item + 1}](#research-note/fixture-summary)`).join("、")}，保留结论。` };
    if (kind.startsWith("mixed")) {
      switch (index % 5) {
        case 0: return { id, type: "paragraph", text: `混合段落 ${index}，${Array.from({ length: 4 }, (_, item) => `$x_{${item}}^2+y^2=z^2$ [来源${item + 1}](#research-note/fixture-summary)`).join("；")}。` };
        case 1: return { id, type: "formula", tex: `\\sum_{i=1}^{${index % 20 + 2}} x_i^2 = y^2`, caption: `公式 ${index}` };
        case 2: return { id, type: "list", items: [`步骤 ${index}：${Array.from({ length: 4 }, (_, item) => `$a_{${item}}$`).join("、")}`, `${Array.from({ length: 4 }, (_, item) => `[来源${item + 1}](#research-note/fixture-summary)`).join("、")}`] };
        case 3: return { id, type: "heading", level: 3, text: `阶段 ${index} 与 ${Array.from({ length: 4 }, (_, item) => `[来源${item + 1}](#research-note/fixture-summary)`).join("、")}` };
        default: return { id, type: "paragraph", text: `普通说明 ${index}，${Array.from({ length: 4 }, (_, item) => `$\\sqrt{x_{${item}}}$`).join("；")}。` };
      }
    }
    return { id, type: "paragraph", text: `第 ${index} 段是用于性能测量的虚构纯文本，包含足够长的推理说明与稳定的布局内容。` };
  });
}

function stateFor(kind: Profile) {
  const state = createNotebookFixture();
  const note = state.notes.find(item => item.id === "fixture-definition")!;
  note.id = noteId;
  note.title = `编辑性能虚构样例 ${kind}`;
  note.blocks = benchmarkBlocks(kind);
  state.activeNoteId = noteId;
  state.view = "notes";
  state.open = true;
  return state;
}

type Action = "menu" | "insert" | "edit" | "enter";

// Start at the captured real input event, excluding Playwright's scrolling and actionability checks.
// Wait for the requested focus/line, then allow a paint before sampling elapsed time.
async function measure(page: Page, action: Action, perform: () => Promise<void>) {
  await page.evaluate(action => {
    window.blockPaintTime = new Promise<number>((resolve, reject) => {
      const event = action === "enter" ? "keydown" : "pointerdown";
      document.addEventListener(event, () => {
        const start = performance.now();
        const initialLines = document.activeElement?.childElementCount ?? 0;
        const ready = () => {
          const active = document.activeElement;
          const focused = action === "menu"
            ? active?.matches('.research-block-insert-search input')
            : active?.matches('.research-editable-text [contenteditable="true"]');
          if (performance.now() - start > 30_000) return reject(new Error(`未进入预期编辑状态 ${action}`));
          if (!focused || (action === "enter" && (active?.childElementCount ?? 0) <= initialLines)) {
            requestAnimationFrame(ready);
            return;
          }
          requestAnimationFrame(() => resolve(performance.now() - start));
        };
        requestAnimationFrame(ready);
      }, { capture: true, once: true });
    });
  }, action);
  await perform();
  return page.evaluate(() => window.blockPaintTime!);
}

function medianMs(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10;
}

for (const kind of profiles) {
  test(`long note interactions ${kind}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: {
      libraries: [{ id: "default", name: "默认资料库", directory: null }], contextDefaults: {},
    } }));
    await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
    page.on("pageerror", error => { throw error; });
    const state = stateFor(kind);
    const count = state.notes.find(item => item.id === noteId)!.blocks.length;
    await page.addInitScript(snapshot => {
      localStorage.setItem("mewiki:research-notebook", JSON.stringify(snapshot));
      localStorage.setItem("mewiki:locale", "zh-CN");
      localStorage.setItem("mewiki:research-notebook-mode", "edit");
      localStorage.setItem("mewiki:research-notebook-outline-collapsed", "true");
    }, state);
    await page.goto("/");
    const body = page.locator(`[data-reading-note-id="${noteId}"] .research-note-main > .research-note-scroll > .research-note-blocks`);
    const blocks = body.locator(":scope > section[data-block-id]");
    await expect(blocks).toHaveCount(count, { timeout: 60_000 });
    await expect(blocks.first()).toHaveAttribute("data-block-id", kind + "-0");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const menuMs = [], insertMs = [], editMs = [], enterMs = [];
    const trigger = body.locator(':scope > .research-note-insert-tail .research-block-insert-trigger');
    const menu = page.locator('.research-block-insert-popover[data-mode="insert"]');
    for (let index = 0; index < rounds; index++) {
      menuMs.push(await measure(page, "menu", () => trigger.click()));
      insertMs.push(await measure(page, "insert", () => menu.locator('[data-insert-type="paragraph"]').click()));
      await expect(blocks).toHaveCount(count + index + 1);
      const editor = blocks.last().locator('[contenteditable=true]');
      await expect(editor).toBeFocused();
      const text = `新增内容 ${index}`;
      await page.keyboard.insertText(text);
      await editor.press("Escape");
      await expect(blocks.last().locator(".research-editable-text")).toHaveText(text);
    }
    for (let index = 0; index < rounds; index++) {
      const block = body.locator(`[data-block-id="${kind}-${kind === "formula-blocks" ? index : index * 5}"]`);
      const editable = block.locator(".research-editable-text");
      editMs.push(await measure(page, "edit", () => editable.click({ position: { x: 8, y: 10 } })));
      const editor = block.locator('[contenteditable="true"]');
      await expect(editor).toBeFocused();
      await editor.press("Control+End");
      enterMs.push(await measure(page, "enter", () => editor.press("Enter")));
      await expect(editor.locator(":scope > p")).toHaveCount(2);
      await expect(editor.locator(":scope > p").last()).toHaveText("");
      await expect(editor).toBeFocused();
      await editor.press("Escape");
    }
    console.log("长笔记响应时间中位数（毫秒）", JSON.stringify({
      kind, count, rounds, menu: medianMs(menuMs), insert: medianMs(insertMs),
      edit: medianMs(editMs), enter: medianMs(enterMs),
    }));
  });
}
