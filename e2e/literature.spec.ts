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
  await page.route("**/citation-metadata", route => route.fulfill({ json: { doi: "10.1234/second", title: "第二篇论文", authors: "陈宁", year: "2024" } }));
  await page.goto("/?page=research-notebook");
  await page.getByRole("button", { name: "收录到文献库", exact: true }).click();
  await expect(page.getByText("已收录到文献库")).toBeVisible();
  await page.getByRole("button", { name: "收录到文献库", exact: true }).click();
  await expect(page.getByText("该文献已收录。")).toBeVisible();
  await expect(page.getByText("保留这条阅读笔记。")).toBeVisible();
  await page.getByRole("tab", { name: "文献库", exact: true }).click();
  await page.locator("#research-literature-sidebar").getByRole("button", { name: "新增文献", exact: true }).click();
  const form = page.getByRole("dialog", { name: "文献资料", exact: true });
  await form.getByRole("textbox", { name: "文献 DOI", exact: true }).fill("10.1234/second");
  await form.getByRole("textbox", { name: "文献 DOI", exact: true }).press("Enter");
  await expect(form.getByRole("textbox", { name: "文献标题", exact: true })).toHaveValue("第二篇论文");
  await form.getByRole("button", { name: "保存", exact: true }).click();
  await expect(form).toHaveCount(0);
  const picker = page.getByRole("dialog", { name: "文献引用", exact: true });
  const openPicker = async (id: string, body: string) => {
    const block = page.locator('[data-block-id="' + id + '"]');
    await block.getByText(body, { exact: true }).click();
    const editor = block.locator('[contenteditable="true"]');
    await editor.press("End");
    await editor.press("Control+Shift+l");
    await expect(picker).toBeVisible();
    return block;
  };
  const claim = await openPicker("claim", "一个小观点。");
  const search = picker.getByRole("searchbox");
  await search.fill("已有");
  await picker.getByRole("checkbox", { name: "已有论文" }).check();
  await picker.getByRole("spinbutton").fill("18");
  await search.fill("陈宁");
  await picker.getByRole("checkbox", { name: /第二篇论文/ }).check();
  await picker.getByRole("button", { name: "插入文献引用 2" }).click();
  const other = await openPicker("other-claim", "同一来源。");
  await picker.getByRole("checkbox", { name: /第二篇论文/ }).check();
  await picker.getByRole("button", { name: "插入文献引用 1" }).click();
  await other.locator('[contenteditable="true"]').press("Escape");
  await expect(other.getByRole("button", { name: "[2]", exact: true })).toBeVisible();
  await claim.getByRole("button", { name: "[1 第 18 页, 2]", exact: true }).click();
  const details = page.getByRole("dialog", { name: "引用的文献" });
  await expect(details.getByText("1. 已有论文")).toBeVisible();
  await expect(details.getByText("2. 第二篇论文")).toBeVisible();
  await page.reload();
  await expect(other.getByRole("button", { name: "[2]", exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await runNotebookAction(page.getByTestId("research-notebook"), "导出 Markdown");
  const markdown = await readFile(await (await download).path(), "utf8");
  const [, bibliography] = markdown.split("\n## 参考文献\n");
  expect(bibliography).toContain("1. 已有论文");
  expect(bibliography.match(/第二篇论文/g)).toHaveLength(1);
});
