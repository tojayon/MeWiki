import { expect, test, type Page } from '@playwright/test';
import { createResearchNote } from '../src/domain/researchNotebook.ts';
import { researchNoteLinkUrl } from '../src/domain/researchNoteLinks.ts';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { openNotebookMoreMenu, runNotebookAction } from './helpers/researchNotebook.ts';
import { confirmDeletion } from './helpers/deleteConfirmation.ts';

async function setup(page: Page, narrow = false, includeFoundation = false) {
  const state = createNotebookFixture();
  state.view = 'notes';
  state.activeNoteId = 'tabs-first';
  state.notes = [
    { ...createResearchNote('导航笔记甲'), id: 'tabs-first', blocks: [
      { id: 'tabs-link', type: 'paragraph', text: `[参考笔记乙](${researchNoteLinkUrl('tabs-second')})` },
    ] },
    { ...createResearchNote('参考笔记乙'), id: 'tabs-second', blocks: [
      { id: 'tabs-formula', type: 'formula', tex: '', caption: '矩阵示例公式', parts: [{ type: 'symbol', entryId: 'example-matrix', bindings: {} }] },
      { id: 'tabs-note-text', type: 'paragraph', text: '右侧可编辑正文。' },
    ] },
  ];
  if (includeFoundation) {
    state.notes[0].blocks.push({ id: 'tabs-foundation-link', type: 'paragraph', text: `[对照理论](${researchNoteLinkUrl('tabs-foundation')})` });
    state.notes.push({ ...createResearchNote('对照理论'), id: 'tabs-foundation', library: 'foundation', blocks: [
      { id: 'tabs-given', type: 'paragraph', section: 'given', text: '已知条件。' },
      { id: 'tabs-derivation', type: 'paragraph', text: '完整的推导过程。' },
      { id: 'tabs-conclusion', type: 'paragraph', section: 'conclusion', text: '理论结论。' },
    ] });
  }
  if (narrow) {
    await page.setViewportSize({ width: 390, height: 680 });
    await page.emulateMedia({ colorScheme: 'dark' });
  }
  await page.addInitScript(({ state, narrow }) => {
    localStorage.setItem('mewiki:research-notebook', JSON.stringify(state));
    localStorage.setItem('mewiki:locale', narrow ? 'en' : 'zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode', 'read');
    localStorage.setItem('mewiki:research-notebook-sidebar-collapsed', 'false');
    localStorage.setItem('mewiki:research-notebook-outline-collapsed', String(narrow));
  }, { state, narrow });
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: { libraries: [{ id: 'default', name: '标签页测试库', directory: null }], contextDefaults: {} } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.goto('/');
  const workspace = page.getByTestId('research-notebook');
  await expect(workspace.getByLabel(narrow ? 'Note title' : '笔记标题', { exact: true })).toHaveValue('导航笔记甲');
  return workspace;
}

test('keeps the foundation rim in every note view and distinguishes research notes', async ({ page }) => {
  const workspace = await setup(page, false, true);
  const primary = workspace.locator('[data-reading-pane-id="primary"]');
  const rim = (surface: ReturnType<typeof workspace.locator>) => surface.evaluate(element => {
    const style = getComputedStyle(element, '::after');
    return { corners: style.backgroundImage.match(/radial-gradient/g)?.length ?? 0, pointerEvents: style.pointerEvents };
  });
  const main = primary.locator('.research-note-main');
  const frame = primary.locator('.research-note-content-frame');
  const expectRim = (surface: ReturnType<typeof workspace.locator>) =>
    expect.poll(() => rim(surface)).toEqual({ corners: 4, pointerEvents: 'none' });

  expect((await rim(main)).corners).toBe(0);
  await workspace.getByRole('link', { name: '对照理论', exact: true }).click();
  const split = workspace.locator('.research-reading-pane[data-reading-note-id="tabs-foundation"]');
  await expectRim(split.locator('.research-note-page'));
  expect((await rim(main)).corners).toBe(0);
  await split.getByRole('button', { name: '关闭阅读笔记 对照理论', exact: true }).click();

  await workspace.getByRole('tab', { name: '基础理论', exact: true }).click();
  await workspace.locator('#research-notebook-sidebar').getByRole('button', { name: '对照理论', exact: true }).click();
  for (const mode of ['切换为编辑模式', '切换为只读模式']) {
    await expect(frame).toHaveAttribute('data-drawers-enabled', 'false');
    await expectRim(main);
    await runNotebookAction(workspace, '展开条件与结论');
    await expect(frame).toHaveAttribute('data-drawers-enabled', 'true');
    await expectRim(main);
    await runNotebookAction(workspace, '返回完整正文');
    await runNotebookAction(workspace, mode);
  }
  await runNotebookAction(workspace, '平分并铺满条件与结论');
  await expect(frame).toHaveAttribute('data-derivation-hidden', 'true');
  await expectRim(frame);

  const menu = await openNotebookMoreMenu(workspace);
  await menu.getByRole('menuitem', { name: '本篇推导图', exact: true }).click();
  await expectRim(primary.locator('.theory-map-workspace'));
});

test('switches and closes primary notes and formula destinations from the right panel', async ({ page }, info) => {
  const workspace = await setup(page);
  const sidebar = workspace.locator('#research-notebook-sidebar');
  await sidebar.getByRole('button', { name: '参考笔记乙', exact: true }).click();
  await workspace.locator('.research-notebook-mode-tabs').getByRole('tab', { name: '符号', exact: true }).click();
  await workspace.locator('#research-dictionary-sidebar').getByRole('button', { name: '线性映射矩阵', exact: true }).click();
  await workspace.locator('#research-note-outline').getByRole('button', { name: /矩阵示例公式/ }).click();
  await expect(workspace.locator('[data-block-id="tabs-formula"]')).toHaveClass(/is-formula-target/);

  await workspace.getByRole('tab', { name: '标签页管理', exact: true }).click();
  const tabs = workspace.getByRole('tabpanel', { name: '标签页管理', exact: true });
  const first = tabs.getByRole('button', { name: '导航笔记甲', exact: true });
  const formula = tabs.getByRole('button', { name: '矩阵示例公式', exact: true });
  await expect(formula).toHaveAttribute('aria-current', 'page');
  await page.screenshot({ path: info.outputPath('desktop.png') });
  await formula.focus();
  await page.keyboard.press('Home');
  await expect(first).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(workspace.getByLabel('笔记标题', { exact: true })).toHaveValue('导航笔记甲');
  await formula.click();
  await expect(workspace.locator('[data-block-id="tabs-formula"]')).toBeFocused();
  await tabs.getByRole('button', { name: '关闭标签页 矩阵示例公式', exact: true }).click();
  await expect(formula).toHaveCount(0);
  await tabs.getByRole('button', { name: '参考笔记乙', exact: true }).click();
  await expect(workspace.getByLabel('笔记标题', { exact: true })).toHaveValue('参考笔记乙');
  await expect(workspace.locator('[data-block-id="tabs-formula"]')).toHaveCount(1);
  await expect(workspace.locator('.is-formula-target')).toHaveCount(0);
  await expect(tabs.getByRole('button', { name: '线性映射矩阵', exact: true })).toBeVisible();
});

test('edits a note opened from a reference link in the right reading pane', async ({ page }) => {
  const workspace = await setup(page);
  await workspace.getByRole('link', { name: '参考笔记乙', exact: true }).click();
  const pane = workspace.locator('.research-reading-pane[data-reading-note-id="tabs-second"]');
  await expect(pane).toBeVisible();
  await pane.getByRole('button', { name: '切换为编辑模式', exact: true }).click();
  await pane.getByRole('textbox', { name: '笔记标题', exact: true }).fill('右侧编辑的标题');
  const formula = pane.locator('[data-block-id="tabs-formula"]');
  const formulaEdit = formula.getByRole('button', { name: '编辑公式', exact: true });
  const formulaMenu = formula.getByRole('button', { name: '内容块操作', exact: true });
  const formulaDelete = formula.getByRole('button', { name: '删除笔记内容块', exact: true });
  await formula.locator('.formula').hover();
  await expect(formulaDelete).toHaveCSS('opacity', '0');
  await formula.locator('.formula').click();
  await expect(formulaEdit).toHaveCSS('opacity', '1');
  await expect(formulaMenu).toHaveCSS('opacity', '1');
  await expect(formulaDelete).toHaveCSS('opacity', '1');
  await formulaMenu.click();
  await expect(formula.getByRole('button', { name: '下方插入', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  const textBlock = pane.locator('[data-block-id="tabs-note-text"]');
  await textBlock.getByRole('textbox', { name: '分屏笔记正文', exact: true }).click();
  const textDelete = textBlock.getByRole('button', { name: '删除笔记内容块', exact: true });
  await expect(formulaDelete).toHaveCSS('opacity', '0');
  await expect(textDelete).toHaveCSS('opacity', '1');
  const editor = textBlock.locator('[contenteditable="true"]');
  await editor.fill('右侧笔记已修改。');
  await editor.press('Escape');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mewiki:research-notebook')!).notes.find((note: { id: string }) => note.id === 'tabs-second').blocks.find((block: { id: string }) => block.id === 'tabs-note-text').text)).toBe('右侧笔记已修改。');
  await expect(pane.getByRole('textbox', { name: '笔记标题', exact: true })).toHaveValue('右侧编辑的标题');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mewiki:research-notebook')!).notes.find((note: { id: string }) => note.id === 'tabs-second').title)).toBe('右侧编辑的标题');
  await textDelete.click();
  await confirmDeletion(page);
  await expect(textBlock).toHaveCount(0);
  await expect(formula).toBeVisible();
  await expect(workspace.locator('[data-reading-pane-id="primary"] [data-block-id="tabs-link"]')).toBeVisible();
});

test('closes the last tab and allows the same note to be opened again', async ({ page }) => {
  const workspace = await setup(page);
  await workspace.getByRole('tab', { name: '标签页管理', exact: true }).click();
  const tabs = workspace.getByRole('tabpanel', { name: '标签页管理', exact: true });
  await tabs.getByRole('button', { name: '关闭标签页 导航笔记甲', exact: true }).click();
  await expect(tabs.getByText('暂无打开的标签页。')).toBeVisible();
  await expect(workspace.getByLabel('笔记标题', { exact: true })).toHaveCount(0);
  await workspace.locator('#research-notebook-sidebar').getByRole('button', { name: '导航笔记甲', exact: true }).click();
  await expect(tabs.getByRole('button', { name: '导航笔记甲', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('activates an existing reading split and closes the temporary vertical panel after selection', async ({ page }, info) => {
  const workspace = await setup(page, true);
  await workspace.getByRole('link', { name: '参考笔记乙', exact: true }).click();
  const split = workspace.locator('[data-reading-note-id="tabs-second"]');
  await expect(split).toHaveAttribute('data-reading-active', 'true');
  const splitTabs = workspace.getByRole('tablist', { name: 'Pane 2', exact: true });
  await expect(splitTabs.getByRole('tab', { name: '参考笔记乙', exact: true })).toBeInViewport();
  await expect(workspace.getByRole('tablist', { name: 'Pane 1', exact: true })).not.toBeInViewport();
  const trigger = workspace.locator('.research-sidebar-ribbon.is-right').getByRole('tab', { name: 'Manage tabs', exact: true });
  await trigger.click();
  const tabs = workspace.getByRole('tabpanel', { name: 'Manage tabs', exact: true });
  await expect(tabs.getByRole('button', { name: '参考笔记乙', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.screenshot({ path: info.outputPath('narrow-dark.png') });
  await tabs.getByRole('button', { name: '导航笔记甲', exact: true }).click();
  await expect(trigger).toBeFocused();
  await expect(tabs).toHaveCount(0);
  await expect(split).toHaveAttribute('data-reading-active', 'false');
  await trigger.press('Enter');
  await tabs.getByRole('button', { name: 'Close tab 参考笔记乙', exact: true }).click();
  await expect(split).toHaveCount(0);
  await expect(tabs.getByRole('button', { name: '导航笔记甲', exact: true })).toBeFocused();
});

test('uses the center tab strip for switching, pinning, reordering, middle close and session restore', async ({ page }) => {
  const workspace = await setup(page);
  const strip = workspace.locator('.research-workspace-tab-strip');
  const first = strip.getByRole('tab', { name: '导航笔记甲', exact: true });
  await expect(strip).toBeVisible();
  const sidebar = (await workspace.locator('.research-notebook-mode-tabs').boundingBox())!;
  const bar = (await workspace.locator('.research-workspace-tab-header').boundingBox())!;
  const editor = (await workspace.locator('[data-reading-pane-id="primary"]').boundingBox())!;
  expect(bar.x).toBeGreaterThanOrEqual(sidebar.x + sidebar.width);
  expect(bar.y).toBeCloseTo(sidebar.y, 0);
  expect(bar.x + bar.width).toBeCloseTo(editor.x + editor.width, 0);
  expect(bar.y + bar.height).toBeLessThanOrEqual(editor.y);
  await workspace.locator('#research-notebook-sidebar').getByRole('button', { name: '参考笔记乙', exact: true }).click();
  const second = strip.getByRole('tab', { name: '参考笔记乙', exact: true });
  await expect(second).toBeVisible();

  await first.click();
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Tab');
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Alt+[');
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Alt+]');
  await expect(second).toHaveAttribute('aria-selected', 'true');

  const secondItem = second.locator('xpath=..');
  const pin = secondItem.locator('[data-tab-action="pin"]');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(strip.getByRole('tab').first()).toHaveAccessibleName('参考笔记乙');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');

  const firstBox = (await first.boundingBox())!;
  const secondBox = (await second.boundingBox())!;
  await page.mouse.move(secondBox.x + secondBox.width / 2, secondBox.y + secondBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(firstBox.x + firstBox.width - 5, firstBox.y + firstBox.height / 2);
  await page.mouse.up();
  await expect(strip.getByRole('tab').first()).toHaveAccessibleName('导航笔记甲');
  await second.click({ button: 'middle' });
  await expect(second).toHaveCount(0);

  await workspace.locator('#research-notebook-sidebar').getByRole('button', { name: '参考笔记乙', exact: true }).click();
  const reopened = strip.getByRole('tab', { name: '参考笔记乙', exact: true });
  await expect(reopened).toBeVisible();
  const reopenedPin = reopened.locator('xpath=..').locator('[data-tab-action="pin"]');
  await reopenedPin.click();
  await reopened.click();
  await expect(reopened).toHaveAttribute('aria-selected', 'true');

  await page.reload();
  const restoredStrip = workspace.locator('.research-workspace-tab-strip');
  const restoredSecond = restoredStrip.getByRole('tab', { name: '参考笔记乙', exact: true });
  await expect(restoredSecond).toHaveAttribute('aria-selected', 'true');
  await expect(restoredStrip.getByRole('tab').first()).toHaveAccessibleName('参考笔记乙');
  await expect(restoredSecond.locator('xpath=..').locator('[data-tab-action="pin"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(restoredStrip.getByRole('tab', { name: '导航笔记甲', exact: true })).toBeVisible();
});

test('restores the note scroll position when switching workspace tabs', async ({ page }) => {
  const workspace = await setup(page);
  await page.addStyleTag({ content: '.research-note-scroll > .research-note-blocks-with-controls { min-height: 1600px !important; }' });
  const scroll = workspace.locator('[data-reading-pane-id="primary"] .research-note-scroll');
  await scroll.evaluate(element => { element.scrollTop = 340; element.dispatchEvent(new Event('scroll')); });
  await expect.poll(() => page.evaluate(() => {
    const entries = JSON.parse(localStorage.getItem('mewiki:workspace-scroll:v1:default') ?? '[]');
    return entries.find((entry: unknown[]) => entry[0] === '["note","tabs-first"]')?.[1];
  })).toBe(340);

  const strip = workspace.locator('.research-workspace-tab-strip');
  await workspace.locator('#research-notebook-sidebar').getByRole('button', { name: '参考笔记乙', exact: true }).click();
  await expect.poll(() => scroll.evaluate(element => element.scrollTop)).toBe(0);
  await strip.getByRole('tab', { name: '导航笔记甲', exact: true }).click();
  await expect.poll(() => scroll.evaluate(element => element.scrollTop)).toBe(340);
});

test('creates a reading split from the center tab menu', async ({ page }) => {
  const workspace = await setup(page);
  await workspace.locator('#research-notebook-sidebar').getByRole('button', { name: '参考笔记乙', exact: true }).click();
  const strip = workspace.locator('.research-workspace-tab-strip');
  await strip.getByRole('tab', { name: '导航笔记甲', exact: true }).click();
  const second = strip.getByRole('tab', { name: '参考笔记乙', exact: true });
  await second.click({ button: 'right' });
  await workspace.getByRole('menuitem', { name: '向右分屏', exact: true }).click();
  const split = workspace.locator('.research-reading-pane[data-reading-note-id="tabs-second"]');
  await expect(split).toBeVisible();
  await expect(split).toHaveAttribute('data-reading-active', 'true');
  await expect(workspace.locator('.research-reading-rail')).toHaveClass(/has-splits/);
  const first = strip.getByRole('tab', { name: '导航笔记甲', exact: true });
  await first.locator('xpath=..').locator('[data-tab-action="close"]').click();
  await expect(first).toHaveCount(0);
  await expect(workspace.getByLabel('笔记标题', { exact: true })).toHaveValue('参考笔记乙');
  await expect(strip.getByRole('tab', { name: '参考笔记乙', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('drops a note tab at the reading edge to create a split', async ({ page }) => {
  const workspace = await setup(page);
  await workspace.locator('#research-notebook-sidebar').getByRole('button', { name: '参考笔记乙', exact: true }).click();
  const strip = workspace.locator('.research-workspace-tab-strip');
  const tab = strip.getByRole('tab', { name: '参考笔记乙', exact: true });
  const tabBox = (await tab.boundingBox())!;
  const rail = workspace.locator('.research-reading-rail');
  const railBox = (await rail.boundingBox())!;
  await page.mouse.move(tabBox.x + tabBox.width / 2, tabBox.y + tabBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(railBox.x + railBox.width - 2, railBox.y + railBox.height / 2, { steps: 8 });
  await expect(workspace.locator('.research-strip-split-preview[data-side="right"]')).toBeVisible();
  await page.mouse.up();
  await expect(workspace.locator('.research-reading-pane[data-reading-note-id="tabs-second"]')).toBeVisible();
  await expect(rail).toHaveClass(/has-splits/);
});

test('aligns three tab groups to their panes, renumbers moved panes and restores the layout', async ({ page }, info) => {
  await page.setViewportSize({ width: 2040, height: 900 });
  const workspace = await setup(page, false, true);
  const rail = workspace.locator('.research-reading-rail');
  const primary = rail.locator('[data-reading-pane-id="primary"]');
  await primary.getByRole('link', { name: '参考笔记乙', exact: true }).click();
  const rightTabs = rail.getByRole('tablist', { name: '第 2 屏', exact: true });
  await rightTabs.getByRole('tab', { name: '参考笔记乙', exact: true }).click({ button: 'right' });
  await workspace.getByRole('menuitem', { name: '向左分屏', exact: true }).click();
  await primary.getByRole('link', { name: '对照理论', exact: true }).click();

  const checkOrder = async (ids: string[], titles: string[]) => {
    const panes = rail.locator('.research-workspace-pane');
    await expect(panes).toHaveCount(3);
    for (let index = 0; index < 3; index++) {
      const pane = panes.nth(index);
      const tabs = pane.getByRole('tablist', { name: `第 ${index + 1} 屏`, exact: true });
      await expect(tabs.getByRole('tab', { name: titles[index], exact: true })).toBeVisible();
      const body = pane.locator('[data-reading-pane-id]');
      await expect(body).toHaveAttribute('data-reading-note-id', ids[index]);
      const header = (await pane.locator('.research-workspace-tab-header').boundingBox())!;
      const bounds = (await body.boundingBox())!;
      expect(header.x).toBeCloseTo(bounds.x, 0);
      expect(header.width).toBeCloseTo(bounds.width, 0);
      expect(header.y + header.height).toBeCloseTo(bounds.y, 0);
      if (index > 0) {
        const previous = (await panes.nth(index - 1).boundingBox())!;
        expect(header.x).toBeCloseTo(previous.x + previous.width + 1, 0);
      }
    }
  };
  await checkOrder(['tabs-second', 'tabs-first', 'tabs-foundation'], ['参考笔记乙', '导航笔记甲', '对照理论']);
  const leftTab = rail.getByRole('tablist', { name: '第 1 屏', exact: true }).getByRole('tab', { name: '参考笔记乙', exact: true });
  await leftTab.click();
  await expect(rail.locator('[data-reading-note-id="tabs-second"]')).toHaveAttribute('data-reading-active', 'true');
  await page.keyboard.press('Alt+]');
  await expect(primary).toHaveAttribute('data-reading-active', 'true');
  await leftTab.click({ button: 'right' });
  await workspace.getByRole('menuitem', { name: '向右分屏', exact: true }).click();
  const newIds = ['tabs-first', 'tabs-foundation', 'tabs-second'];
  const newTitles = ['导航笔记甲', '对照理论', '参考笔记乙'];
  await checkOrder(newIds, newTitles);
  await page.reload();
  await checkOrder(newIds, newTitles);
  await expect(rail.locator('[data-reading-note-id="tabs-second"]')).toHaveAttribute('data-reading-active', 'true');
  await page.screenshot({ path: info.outputPath('three-pane-tabs.png'), clip: { x: 0, y: 0, width: 2040, height: 310 } });
});
