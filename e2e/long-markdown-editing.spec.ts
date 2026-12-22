import { expect, test, type Page } from "@playwright/test";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";

const paragraphs = 180;
const rounds = 7;

declare global {
  interface Window {
    longMarkdownPaint?: Promise<number>;
    stopMarkdownProbe?: () => number;
  }
}

// Capture the real keystroke and wait for the expected change and a paint opportunity.
async function keyToPaint(page: Page, key: "Enter" | "x") {
  await page.evaluate(key => {
    window.longMarkdownPaint = new Promise(resolve => {
      document.addEventListener("keydown", () => {
        const start = performance.now();
        const editor = document.activeElement!;
        const count = editor.childElementCount;
        const ready = () => {
          const changed = key === "Enter" ? editor.childElementCount === count + 1 : editor.lastElementChild?.textContent?.endsWith("x");
          if (document.activeElement !== editor || !changed) {
            requestAnimationFrame(ready);
            return;
          }
          requestAnimationFrame(() => resolve(performance.now() - start));
        };
        requestAnimationFrame(ready);
      }, { capture: true, once: true });
    });
  }, key);
  await page.keyboard.press(key);
  return page.evaluate(() => window.longMarkdownPaint!);
}

function median(values: number[]) {
  return Math.round(values.sort((a, b) => a - b)[Math.floor(values.length / 2)] * 10) / 10;
}

test("单个长 Markdown 块换行和打字时保留排版、引用与撤销，不逐键序列化全文", async ({ page }) => {
  test.setTimeout(120_000);
  const state = createNotebookFixture();
  const note = state.notes.find(item => item.id === "fixture-definition")!;
  const text = Array.from({ length: paragraphs }, (_, i) =>
    `第 ${i + 1} 组数据的 **加粗结论** 包含公式 $x_{${i}}^2+y^2=z^2$，对照 [来源](#research-note/fixture-summary) 和 [说明](https://example.org/${i}) 后记录结果。`
  ).join("\n\n");
  note.blocks = [{ id: "long-markdown", type: "markdown", kind: "markdown", text }];
  state.activeNoteId = note.id;
  state.open = true;
  state.view = "notes";
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: {
    libraries: [{ id: "default", name: "默认资料库", directory: null }], contextDefaults: {},
  } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.addInitScript(snapshot => {
    if (!localStorage.getItem("mewiki:research-notebook")) localStorage.setItem("mewiki:research-notebook", JSON.stringify(snapshot));
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
    localStorage.setItem("mewiki:research-notebook-outline-collapsed", "true");
  }, state);
  await page.goto("/");
  const block = page.locator('[data-block-id="long-markdown"]');
  await block.locator(".research-editable-text p").last().click({ position: { x: 6, y: 10 } });
  const editor = block.locator('[contenteditable="true"]');
  const lines = editor.locator(":scope > p");
  await expect(editor).toBeFocused();
  await expect(lines).toHaveCount(paragraphs);
  await expect(editor.locator('[data-reference-kind="note"]')).toHaveCount(paragraphs);
  await editor.press("Control+End");
  await page.keyboard.insertText("临时草稿");
  await expect(lines.last()).toContainText("临时草稿");
  await editor.press("Control+z");
  await expect(lines.last()).not.toContainText("临时草稿");

  // Count only whole-source caret stamps and complete semantic document comparisons.
  // Save and mention resolution intentionally run outside this probe.
  await page.evaluate(minLength => {
    const stringify = JSON.stringify;
    let count = 0;
    JSON.stringify = new Proxy(stringify, {
      apply(target, receiver, args) {
        const value = args[0];
        if ((Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && value[0].length >= minLength && typeof value[1] === "number")
            || (value?.type === "doc" && value.children?.length >= 100)) count++;
        return Reflect.apply(target, receiver, args);
      },
    });
    window.stopMarkdownProbe = () => { JSON.stringify = stringify; return count; };
  }, text.length);
  const enter = [], typing = [];
  for (let i = 0; i < rounds; i++) {
    enter.push(await keyToPaint(page, "Enter"));
    await expect(lines.last()).toHaveText("");
    typing.push(await keyToPaint(page, "x"));
    await page.keyboard.insertText(`续写${i}。`);
    await expect(lines.last()).toHaveText(`x续写${i}。`);
  }
  const fullSerializations = await page.evaluate(() => window.stopMarkdownProbe!());
  console.log("长 Markdown 块响应时间中位数（毫秒）", JSON.stringify({
    paragraphs, rounds, enter: median(enter), typing: median(typing), fullSerializations,
  }));
  await page.keyboard.insertText("@");
  const picker = page.getByRole("dialog", { name: "插入笔记引用", exact: true });
  await expect(picker).toBeVisible();
  await editor.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(editor).toBeFocused();
  await expect(lines.last()).toHaveText(`x续写${rounds - 1}。@`);
  await editor.press("Backspace");
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(block.locator(".research-editable-text p")).toHaveCount(paragraphs + rounds);
  await page.reload();
  await expect(block.locator(".research-editable-text p")).toHaveCount(paragraphs + rounds);
  await expect(block.locator("strong")).toHaveCount(paragraphs);
  await expect(block.locator("annotation")).toHaveCount(paragraphs);
  await expect(block.locator('a[href^="https://example.org/"]')).toHaveCount(paragraphs);
  await expect(block.locator(".research-note-link")).toHaveCount(paragraphs);
  await expect(block.locator(".research-editable-text p").last()).toHaveText(`x续写${rounds - 1}。`);
  expect(fullSerializations).toBe(0);
});
