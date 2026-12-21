import { expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ResearchLibraryStore } from "../server/researchLibraryStore.ts";
import {
  createResearchNotebook,
  createResearchNote,
} from "../src/domain/researchNotebook.ts";
import { researchNoteLinkMarkdown } from "../src/domain/researchNoteLinks.ts";
import {
  RESEARCH_LIBRARY_FILENAME,
  parseResearchLibraryFile,
} from "../src/state/researchLibraryFile.ts";
import { openSettingsSection, closeSettingsPage } from "./helpers/settings.ts";
import {
  enableNotebookEditing,
  runNotebookAction,
} from "./helpers/researchNotebook.ts";

test("upgrades an existing local library and keeps unopened notes through search, autosave recovery and backup", async ({
  page,
}) => {
  const settingsFile = path.resolve(
    process.env.MEWIKI_RESEARCH_SETTINGS || ".mewiki/media-e2e-settings.json",
  );
  const root = await mkdtemp(path.join(tmpdir(), "mewiki-upgrade-e2e-"));
  const directory = path.join(root, "原资料库");
  const store = new ResearchLibraryStore({ settingsFile });
  const first = createResearchNote("初始笔记");
  const second = createResearchNote("推导过程");
  const third = createResearchNote("其他资料");
  first.blocks = [{ id: "body", type: "paragraph", text: "最初的正文" }];
  second.blocks = [
    {
      id: "result",
      type: "paragraph",
      text: "渐近收敛条件 " + researchNoteLinkMarkdown(first),
    },
  ];
  third.blocks = [{ id: "other", type: "paragraph", text: "未打开的独立笔记" }];
  try {
    await rm(settingsFile, { force: true });
    await store.connect({
      directory,
      mode: "create",
      storage: "json",
      notebook: {
        ...createResearchNotebook(),
        notes: [first, second, third],
        activeNoteId: first.id,
        view: "notes",
      },
    });
    const source = path.join(directory, RESEARCH_LIBRARY_FILENAME);
    const bytes = await readFile(source);
    await page.goto("/");
    const panel = page.getByTestId("research-notebook");
    await expect(panel).toContainText("最初的正文");
    const storage = await openSettingsSection(page, "storage");
    await storage.getByRole("switch", { name: "笔记自动保存" }).uncheck();
    await storage.getByRole("button", { name: "升级到 SQLite" }).click();
    await storage.getByRole("button", { name: "确认升级" }).click();
    await expect(storage).toContainText("已升级到 SQLite");
    expect(await readFile(source)).toEqual(bytes);
    await closeSettingsPage(page);
    const requests: string[][] = [];
    const writes: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (req) => {
      const route = new URL(req.url()).pathname;
      if (route === "/api/research-library/notes")
        requests.push(req.postDataJSON().ids);
      if (route === "/api/research-library" && req.method() === "PUT")
        writes.push(req.postData()!);
    });
    await page.reload();
    await expect(panel).toContainText("最初的正文");
    expect([...new Set(requests.flat())]).toEqual([first.id]);
    const tab = page.getByRole("tab", { name: "反向链接", exact: true });
    if (!(await tab.isVisible()))
      await runNotebookAction(panel, "展开文章大纲");
    await tab.click();
    await expect(page.locator(".research-note-outline")).toContainText(
      "推导过程",
    );
    const search = page.getByLabel("搜索研究笔记", { exact: true });
    await search.fill("收敛条件");
    await expect(
      page.getByRole("button", { name: "初始笔记", exact: true }),
    ).not.toBeVisible();
    await page.getByRole("button", { name: "推导过程", exact: true }).click();
    await expect(panel).toContainText("渐近收敛条件");
    expect(requests.flat()).not.toContain(third.id);
    await enableNotebookEditing(panel);
    const title = panel.getByLabel("笔记标题", { exact: true });
    await title.fill("未保存的推导");
    await title.press("Tab");
    await expect(
      panel.getByTestId("research-library-save-status"),
    ).toHaveAttribute("data-save-status", "pending");
    await page.reload();
    await expect(title).toHaveValue("未保存的推导");
    await page.keyboard.press("Control+s");
    await expect(
      panel.getByTestId("research-library-save-status"),
    ).toHaveAttribute("data-save-status", "saved");
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.join("")).not.toContain("未打开的独立笔记");
    const disk = (await store.read()).file!.notebook;
    expect(disk.notes[1].title).toBe("未保存的推导");
    expect(disk.notes[2].blocks).toEqual(third.blocks);
    expect(await readFile(source)).toEqual(bytes);
    await page.reload();
    await expect(panel).toContainText("渐近收敛条件");
    await openSettingsSection(page, "backup");
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "导出完整备份", exact: true })
      .click();
    const backup = await parseResearchLibraryFile(
      await readFile(await (await download).path(), "utf8"),
    );
    expect(backup.notebook.notes).toEqual(disk.notes);
    const history = await openSettingsSection(page,"history");
    await history.getByRole("button", { name: /^预览历史版本 / }).first().click();
    await history.getByRole("button",{name:"确认恢复此版本",exact:true}).click();
    await expect(history).toContainText("已恢复资料库");
    expect((await store.read()).file!.notebook.notes[1].title).toBe(second.title);
    const restore=await openSettingsSection(page,"backup");
    await restore.getByLabel("选择完整资料库备份").setInputFiles({
      name:"模拟备份.webbench.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(backup)),
    });
    await restore.getByRole("button",{name:"确认恢复此版本",exact:true}).click();
    await expect.poll(async()=>(await store.read()).file!.notebook.notes).toEqual(disk.notes);
    expect(await readFile(source)).toEqual(bytes);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
    await rm(settingsFile, { force: true });
    if (
      path.dirname(root) === path.resolve(tmpdir()) &&
      path.basename(root).startsWith("mewiki-upgrade-e2e-")
    )
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
