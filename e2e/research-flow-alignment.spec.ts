import { expect, test, type Page } from "@playwright/test";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { enableNotebookEditing, runNotebookAction } from "./helpers/researchNotebook.ts";

async function openFlow(page: Page, block: object) {
  const note = { ...createResearchNote("流程吸附"), blocks: [block] };
  const initial = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id };
  await page.addInitScript(state => {
    if (localStorage.getItem("flow-alignment-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("flow-alignment-seeded", "1");
  }, initial);
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  return { notebook, flow: notebook.locator(".research-flow-block") };
}

test("shows only the active flow alignment and saves snapped card, split and port positions", async ({ page }) => {
  const bounds = { left: 0, right: 0, top: 0, bottom: 0.48, regionHeight: 192 };
  const { notebook, flow } = await openFlow(page, {
    id: "flow-align", type: "flow", title: "对齐验收",
    steps: [
      { id: "a", title: "采集", text: "", bounds, ports: { right: 0.25 } },
      { id: "b", title: "转发", text: "", bounds: { ...bounds, top: 0.1, bottom: 0.18 } },
    ],
    layout: [{ direction: "columns", ratio: 0.6 }, { stepId: "a" }, { stepId: "b" }],
    edges: [{ id: "send", source: "a", sourcePort: "right", target: "b", targetPort: "left", label: "发送" }],
  });
  const first = flow.locator('[data-flow-step="a"] > .research-callout');
  const second = flow.locator('[data-flow-step="b"] > .research-callout');
  const overlay = flow.locator(".research-flow-alignment");
  const guide = (kind: string) => overlay.locator('[data-flow-alignment="' + kind + '"]');
  await expect(first).toBeVisible();
  await expect(overlay).toHaveCount(0);

  const a = (await first.boundingBox())!, b = (await second.boundingBox())!;
  await page.mouse.move(a.x + 32, a.y + a.height);
  await page.mouse.down();
  await page.mouse.move(a.x + 32, a.y + b.height - 3, { steps: 9 });
  await expect(guide("equal-height")).toHaveText("等高");
  await expect(overlay.locator("rect")).toHaveCount(2);
  await expect.poll(async () => Math.abs((await first.boundingBox())!.height - b.height)).toBeLessThan(1);
  await page.mouse.up();
  await expect(overlay).toHaveCount(0);

  const divider = flow.getByRole("separator", { name: "调整左右分块大小" });
  const split = (await divider.boundingBox())!;
  const cardWidths = a.width + b.width;
  const center = split.x + split.width / 2;
  const equal = center + cardWidths / 2 - a.width;
  await page.mouse.move(center, split.y + split.height / 2);
  await page.mouse.down();
  await page.mouse.move(equal + 3, split.y + split.height / 2, { steps: 9 });
  await expect(guide("equal-split")).toHaveText("50 / 50");
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  await page.mouse.up();
  await expect(overlay).toHaveCount(0);

  const source = flow.getByRole("button", { name: "采集 · 右侧连接点" });
  const destination = flow.getByRole("button", { name: "转发 · 左侧连接点" });
  const origin = (await source.boundingBox())!, target = (await destination.boundingBox())!;
  const x = origin.x + origin.width / 2;
  const y = target.y + target.height / 2;
  await page.mouse.move(x, origin.y + origin.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y - 3, { steps: 10 });
  await expect(guide("port")).toHaveCount(1);
  await expect(overlay.locator("[data-flow-port-tick]")).toHaveCount(3);
  await page.mouse.up();
  await expect(overlay).toHaveCount(0);
  await expect.poll(async () => Math.abs((await source.boundingBox())!.y + origin.height / 2 - y)).toBeLessThan(1);

  await runNotebookAction(notebook, "切换为只读模式");
  await page.reload();
  await expect(first).toBeVisible();
  await expect(overlay).toHaveCount(0);
  await expect.poll(async () => Math.abs((await first.boundingBox())!.height - (await second.boundingBox())!.height)).toBeLessThan(1);
  await expect.poll(async () => Math.abs((await first.boundingBox())!.width - (await second.boundingBox())!.width)).toBeLessThan(1);
  await expect(flow.locator(".research-flow-wire")).toHaveAttribute("d", /^M[^L]+L[^L]+$/);
});

test("aligns two neighboring dividers and removes the guide when Escape cancels the drag", async ({ page }) => {
  const { flow } = await openFlow(page, {
    id: "parallel-splits", type: "flow", title: "对齐分割线",
    steps: ["a", "b", "c", "d"].map(id => ({ id, title: id, text: "" })),
    layout: [
      { direction: "columns" },
      { direction: "rows", ratio: 0.7, rowHeight: 240 }, { stepId: "a" }, { stepId: "b" },
      { direction: "rows", ratio: 0.34, rowHeight: 240 }, { stepId: "c" }, { stepId: "d" },
    ],
    edges: [],
  });
  const dividers = flow.getByRole("separator", { name: "调整上下分块大小" });
  await expect(dividers).toHaveCount(2);
  const first = dividers.nth(0), second = dividers.nth(1);
  const a = (await first.boundingBox())!, b = (await second.boundingBox())!;
  const x = a.x + a.width / 2;
  await page.mouse.move(x, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, b.y + b.height / 2 + 3, { steps: 10 });
  await expect(flow.locator('[data-flow-alignment="split"]')).toHaveCount(1);
  await expect.poll(async () => Math.abs((await first.boundingBox())!.y - (await second.boundingBox())!.y)).toBeLessThan(1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(flow.locator(".research-flow-alignment")).toHaveCount(0);
  await expect(first).toHaveAttribute("aria-valuenow", "70");
});
