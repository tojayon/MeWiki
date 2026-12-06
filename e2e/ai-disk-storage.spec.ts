import { expect, test } from "@playwright/test";
import { openAiWorkspace } from "./helpers/ai.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";

test("reads a saved AI draft from disk in a fresh browser context", async ({ browser, page }) => {
  const notebook = { ...createNotebookFixture(), activeNoteId: "fixture-definition", view: "notes", open: true };
  const start = async (target: typeof page) => {
    await target.addInitScript(value => {
      localStorage.setItem("mewiki:research-notebook", JSON.stringify(value));
      localStorage.setItem("mewiki:locale", "zh-CN");
    }, notebook);
    await target.route("**/api/mewiki/ai/settings", route => route.fulfill({
      json: { revision: "0", defaultProviderId: null, providers: [] },
    }));
    await target.goto("/");
    return openAiWorkspace(target);
  };
  const ai = await start(page);
  const draft = "只从磁盘读取的草稿 " + Date.now();
  const saved = page.waitForResponse(response => response.ok() && response.url().includes("/ai-conversations?") &&
    new URL(response.url()).searchParams.get("operation") === "save");
  await ai.getByRole("textbox", { name: "任务要求", exact: true }).fill(draft);
  await saved;

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin, locale: "zh-CN" });
  try {
    const reopened = await start(await context.newPage());
    await expect(reopened.getByRole("textbox", { name: "任务要求", exact: true })).toHaveValue(draft);
  } finally {
    await context.close();
  }
});
