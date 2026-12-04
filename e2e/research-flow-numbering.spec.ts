import { expect, test } from "@playwright/test";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { enableNotebookEditing, runNotebookAction } from "./helpers/researchNotebook.ts";

test("sets optional numbers in step appearance and keeps them with the card after swapping and reopening", async ({ page }) => {
  const note = { ...createResearchNote("流程编号"), blocks: [{
    id: "numbered-flow", type: "flow", title: "资料复核",
    steps: [{ id: "collect", title: "收集来源", text: "" }, { id: "review", title: "核验来源", text: "" }],
    layout: [{ direction: "columns" }, { stepId: "collect" }, { stepId: "review" }],
    edges: [],
  }] };
  const initial = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id };
  await page.addInitScript(state => {
    if (localStorage.getItem("flow-numbering-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("flow-numbering-seeded", "1");
  }, initial);
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  const flow = notebook.locator(".research-flow-block");
  const collect = flow.locator('[data-flow-step="collect"]');
  const review = flow.locator('[data-flow-step="review"]');
  const dialog = page.getByRole("dialog", { name: "步骤外观" });
  const number = dialog.getByRole("textbox", { name: "步骤编号" });
  const numbers = flow.locator(".research-flow-step-number");
  await expect(numbers).toHaveCount(0);

  await collect.getByRole("button", { name: "步骤外观" }).click();
  await number.fill(" 2A ");
  await number.press("Enter");
  await expect(collect).toHaveAccessibleName("2A 收集来源");
  await expect(collect.getByRole("textbox", { name: "步骤名称" })).toHaveValue("收集来源");
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await review.getByRole("button", { name: "步骤外观" }).click();
  await number.fill("2.1");
  await flow.getByRole("textbox", { name: "流程名称" }).click();
  await expect(review).toHaveAccessibleName("2.1 核验来源");

  await collect.getByRole("button", { name: "交换步骤位置" }).press("Enter");
  await review.getByRole("button", { name: "交换步骤位置" }).press("Enter");
  await expect(numbers).toHaveText(["2.1", "2A"]);
  await runNotebookAction(notebook, "切换为只读模式");
  await page.reload();
  await expect(numbers).toHaveText(["2.1", "2A"]);
  await expect(collect).toHaveAccessibleName("2A 收集来源");
  await expect(review).toHaveAccessibleName("2.1 核验来源");

  await enableNotebookEditing(notebook);
  await review.getByRole("button", { name: "步骤外观" }).click();
  await expect(number).toHaveValue("2.1");
  await number.fill("");
  await flow.getByRole("textbox", { name: "流程名称" }).click();
  await expect(numbers).toHaveText(["2A"]);
  await expect(review).toHaveAccessibleName("核验来源");
});
