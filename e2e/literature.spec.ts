import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { runNotebookAction } from "./helpers/researchNotebook.ts";

test("collects, adds and cites sources with reusable numbers and page locators", async ({ page }) => {
  const note = { ...createResearchNote("文献验证"), id: "literature-note", blocks: [
    { id: "claim", type: "paragraph" as const, text: "一个小观点。" },
    { id: "other-claim", type: "paragraph" as const, text: "同一来源。" },
    { id: "existing", type: "citation" as const, title: "已有论文", doi: "10.1234/existing", notes: "保留这条阅读笔记。" },
  ] };
  const state = { ...createNotebookFixture(), view: "notes", open: true, notes: [note], activeNoteId: note.id };
  await page.addInitScript(snapshot => {
    if (!localStorage.getItem("mewiki:research-notebook")) localStorage.setItem("mewiki:research-notebook", JSON.stringify(snapshot));
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
  }, state);
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: { libraries: [{ id: "default", name: "默认资料库", directory: null }], contextDefaults: {} } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.route("**/citation-metadata", route => route.fulfill({ json: { doi: "10.1234/second", title: "第二篇论文", authors: "陈宁", year: "2024", venue: "IEEE Trans. Autom. Control", volume: "69", issue: "4", pages: "210-218" } }));
  await page.goto("/?page=research-notebook");
  await page.getByRole("button", { name: "收录到文献库", exact: true }).click();
  await expect(page.getByText("已收录到文献库")).toBeVisible();
  await page.getByRole("button", { name: "收录到文献库", exact: true }).click();
  await expect(page.getByText("该文献已收录。")).toBeVisible();
  await expect(page.getByText("保留这条阅读笔记。")).toBeVisible();
  await page.getByRole("tab", { name: "文献库", exact: true }).click();
  const sidebar = page.locator("#research-literature-sidebar");
  const add = sidebar.getByRole("button", { name: "新增文献", exact: true });
  await add.click();
  const form = page.getByRole("dialog", { name: "文献资料", exact: true });
  await form.getByRole("textbox", { name: "文献 DOI", exact: true }).fill("10.1234/second");
  await form.getByRole("textbox", { name: "文献 DOI", exact: true }).press("Enter");
  await expect(form.getByRole("textbox", { name: "文献标题", exact: true })).toHaveValue("第二篇论文");
  await form.getByRole("button", { name: "保存", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(add).toBeFocused();
  const savedEntry = sidebar.getByRole("button", { name: /第二篇论文/ });
  await savedEntry.click();
  await form.getByRole("button", { name: "取消", exact: true }).click();
  await expect(savedEntry).toBeFocused();
  await savedEntry.click();
  await page.keyboard.press("Escape");
  await expect(savedEntry).toBeFocused();
  const picker = page.getByRole("dialog", { name: "文献引用", exact: true });
  const openPicker = async (id: string, body: string, trigger: string) => {
    const block = page.locator('[data-block-id="' + id + '"]');
    await block.getByText(body, { exact: true }).click();
    const editor = block.locator('[contenteditable="true"]');
    await expect(editor).toBeFocused();
    await expect(block.getByRole("button", { name: "插入文献引用", exact: true })).toHaveCount(0);
    await editor.press("End");
    await page.keyboard.insertText(trigger);
    await expect(picker).toBeVisible();
    await expect(picker.getByRole("searchbox")).toBeFocused();
    return block;
  };
  const claim = await openPicker("claim", "一个小观点。", "^");
  const search = picker.getByRole("searchbox");
  await search.fill("已有");
  await picker.getByRole("checkbox", { name: "已有论文" }).check();
  await picker.getByRole("spinbutton").fill("18");
  await search.fill("陈宁");
  await picker.getByRole("checkbox", { name: /第二篇论文/ }).check();
  await picker.getByRole("button", { name: "插入文献引用 2" }).click();
  const other = await openPicker("other-claim", "同一来源。", "……");
  await page.keyboard.press("Escape");
  const editor = other.locator('[contenteditable="true"]');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText("同一来源。……");
  await editor.press("Backspace");
  await page.keyboard.insertText("…");
  await expect(picker).toBeVisible();
  await picker.getByRole("checkbox", { name: /第二篇论文/ }).check();
  await picker.getByRole("button", { name: "插入文献引用 1" }).click();
  await other.locator('[contenteditable="true"]').press("Escape");
  await expect(other.getByRole("button", { name: "[2]", exact: true })).toBeVisible();
  await claim.getByRole("button", { name: "[1 第 18 页, 2]", exact: true }).click();
  const details = page.getByRole("dialog", { name: "引用的文献" });
  await expect(details.getByText("1. 已有论文")).toBeVisible();
  await expect(details.getByText("2. 第二篇论文")).toBeVisible();
  await expect(details.getByRole("button", { name: "关闭", exact: true })).toHaveCount(0);
  await expect(details.getByRole("listitem").last()).toHaveCSS("border-bottom-width", "0px");
  await page.reload();
  await expect(other.getByRole("button", { name: "[2]", exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await runNotebookAction(page.getByTestId("research-notebook"), "导出 Markdown");
  const markdown = await readFile(await (await download).path(), "utf8");
  expect(markdown).toContain("一个小观点。[1 第 18 页, 2]");
  expect(markdown).toContain("同一来源。[2]");
  const [, bibliography] = markdown.split("\n## 参考文献\n");
  expect(bibliography).toContain("“已有论文,”");
  expect(bibliography.match(/第二篇论文/g)).toHaveLength(1);
  const references = page.getByRole("region", { name: "参考文献", exact: true });
  await expect(references.getByRole("listitem")).toHaveCount(2);
  await expect(references.getByRole("listitem").nth(1)).toContainText("[2]陈宁, “第二篇论文,” IEEE Trans. Autom. Control, vol. 69, no. 4, pp. 210–218, 2024");
  await expect(references.locator("em")).toHaveText("IEEE Trans. Autom. Control");

  await claim.getByRole("button", { name: "[1 第 18 页, 2]", exact: true }).dblclick();
  await expect(picker).toBeVisible();
  await expect(details).toHaveCount(0);
  await expect(picker.getByRole("checkbox", { name: "已有论文" })).toBeChecked();
  await expect(picker.getByRole("checkbox", { name: /第二篇论文/ })).toBeChecked();
  await expect(picker.getByRole("spinbutton").first()).toHaveValue("18");
  await picker.getByRole("checkbox", { name: /第二篇论文/ }).uncheck();
  await picker.getByRole("spinbutton").fill("21");
  await picker.getByRole("button", { name: "更新文献引用 1" }).click();
  await claim.locator('[contenteditable="true"]').press("Escape");
  await expect(claim.getByRole("button", { name: "[1 第 21 页]", exact: true })).toBeVisible();
  await expect(other.getByRole("button", { name: "[2]", exact: true })).toBeVisible();
  await page.reload();
  await expect(claim.getByRole("button", { name: "[1 第 21 页]", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "文献库", exact: true }).click();
  const literatureSidebar = page.locator("#research-literature-sidebar");
  await literatureSidebar.getByRole("button", { name: /已有论文/ }).click();
  const citedEditor = page.getByRole("dialog", { name: "文献资料", exact: true });
  await expect(citedEditor.getByRole("button", { name: "删除文献", exact: true })).toBeDisabled();
  await expect(citedEditor.getByRole("button", { name: "删除文献", exact: true })).toHaveAttribute("title", "此文献仍被笔记引用。");
});

test("keeps a resizable citation PDF open while editing the note", async ({ page }) => {
  const pdf = "https://example.com/citation-fixture.pdf";
  const note = { ...createResearchNote("PDF 对照"), id: "pdf-note", blocks: [
    { id: "pdf-claim", type: "paragraph" as const, text: "参考[文献](mewiki-cite:ref=pdf-entry)。" },
    { id: "pdf-text", type: "paragraph" as const, text: "可继续编辑" },
  ] };
  await page.addInitScript(snapshot => {
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(snapshot));
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
    localStorage.setItem("mewiki:research-notebook-sidebar-collapsed", "true");
    localStorage.setItem("mewiki:research-notebook-outline-collapsed", "true");
  }, { ...createNotebookFixture(), view: "notes", open: true, notes: [note], activeNoteId: note.id,
    literature: [{ id: "pdf-entry", title: "示例论文", pdf: { type: "url", url: pdf } }] });
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: { libraries: [{ id: "default", name: "默认资料库", directory: null }], contextDefaults: {} } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.route(pdf, route => route.fulfill({
    path: "docs/wiki/assets/showcase-document.pdf",
    contentType: "application/pdf", headers: { "access-control-allow-origin": "*" },
  }));
  await page.goto("/?page=research-notebook");
  const marker = page.getByRole("button", { name: "[1]", exact: true });
  await marker.click();
  const details = page.getByRole("dialog", { name: "引用的文献" });
  await details.getByRole("link", { name: "PDF 原文" }).click();
  const viewer = page.getByRole("dialog", { name: "示例论文" });
  await expect(details).toHaveCount(0);
  await expect(viewer.locator(".research-pdf-sheet canvas")).toBeVisible();
  await expect(viewer.locator(".research-pdf-search + button")).toHaveAccessibleName("关闭 PDF");
  const edge = viewer.getByRole("button", { name: "调整左边框" });
  const box = (await edge.boundingBox())!;
  const width = (await viewer.boundingBox())!.width;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 42, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await viewer.boundingBox())!.width).toBeLessThan(width - 20);
  await page.getByText("可继续编辑", { exact: true }).click({ position: { x: 20, y: 8 } });
  const editor = page.locator('[data-block-id="pdf-text"] [contenteditable="true"]');
  await editor.press("End");
  await page.keyboard.insertText("。");
  await expect(editor).toHaveText("可继续编辑。");
  await expect(viewer).toBeVisible();
  await viewer.getByRole("button", { name: "关闭 PDF" }).click();
  await expect(viewer).toHaveCount(0);
});

test("previews literature imports, updates matched records, and exports the library", async ({ page }) => {
  const state = { ...createNotebookFixture(), view: "notes", open: true,
    literature: [{ id: "import-existing", itemType: "article-journal", title: "旧题名", doi: "10.1234/import", pdf: { type: "url", url: "https://example.com/original.pdf" }, pdfName: "原文 PDF" }] };
  await page.addInitScript(snapshot => {
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(snapshot));
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
  }, state);
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: { libraries: [{ id: "default", name: "默认资料库", directory: null }], contextDefaults: {} } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.goto("/?page=research-notebook");
  await page.getByRole("tab", { name: "文献库", exact: true }).click();
  const sidebar = page.locator("#research-literature-sidebar");
  await sidebar.getByRole("button", { name: "导入文献", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "文献库导入与导出", exact: true });
  await dialog.getByRole("textbox", { name: "文献导入内容" }).fill(JSON.stringify([
    { id: "external-match", type: "article-journal", title: "更新后的题名", author: [{ literal: "A. Writer" }], DOI: "10.1234/import", publisher: "示例出版社" },
    { id: "new-book", type: "book", title: "新书", author: [{ family: "Li", given: "Ming" }], publisher: "示例出版社", issued: { "date-parts": [[2025]] } },
  ]));
  await expect(dialog.getByText("更新后的题名", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "更新后的题名" })).not.toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "新书" })).toBeChecked();
  await expect(dialog.getByText(/图书 · Ming Li/)).toBeVisible();
  await dialog.screenshot({ path: test.info().outputPath("literature-import.png") });
  await dialog.getByRole("checkbox", { name: "更新后的题名" }).check();
  await dialog.getByRole("button", { name: "导入 2 条" }).click();
  await expect(dialog.getByRole("status")).toContainText("新增 1 条，更新 1 条");
  await dialog.getByRole("button", { name: "导出", exact: true }).click();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "下载", exact: true }).click();
  const json = JSON.parse(await readFile(await (await download).path(), "utf8"));
  expect(json).toHaveLength(2);
  expect(json[0]).toMatchObject({ "mewiki-id": "import-existing", title: "更新后的题名", DOI: "10.1234/import" });
  expect(json[1]).toMatchObject({ "mewiki-id": expect.any(String), type: "book", title: "新书", publisher: "示例出版社" });
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  const updated = sidebar.getByRole("button", { name: /更新后的题名/ });
  await updated.click();
  const editor = page.getByRole("dialog", { name: "文献资料", exact: true });
  await expect(editor.getByRole("button", { name: "阅读关联 PDF" })).toContainText("原文 PDF");
  await editor.screenshot({ path: test.info().outputPath("literature-edit.png") });
  await editor.getByRole("button", { name: "删除文献", exact: true }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText("确定删除文献“更新后的题名”吗？");
  await confirmation.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: /更新后的题名/ })).toHaveCount(0);
});
