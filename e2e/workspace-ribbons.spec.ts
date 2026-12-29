import { expect, test, type Page } from '@playwright/test';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { createResearchNote } from '../src/domain/researchNotebook.ts';
import { createSymbolEntry } from '../src/domain/researchDictionary.ts';
import { expandAiProposalCards, openAiWorkspace } from './helpers/ai.ts';
import { createAiSession } from '../src/ai/session.ts';
import { seedReviewSession } from './helpers/aiReviewFixture.ts';
import { createNoteProposal } from '../src/ai/proposals.ts';
import { runNotebookAction } from './helpers/researchNotebook.ts';

async function setup(page: Page, english = false) {
  const state = createNotebookFixture(); state.open = true; state.view = 'notes'; state.activeNoteId = 'ribbon-source';
  state.notes = [
    { ...createResearchNote('正在阅读的笔记'), id: 'ribbon-source', library: 'research', tags: ['示例/导航'], blocks: [
      { id: 'ribbon-heading', type: 'heading', level: 2, text: '导航标题' },
      { id: 'ribbon-text', type: 'paragraph', text: '正文与浮层分别操作。' },
    ] },
    { ...createResearchNote('另一篇研究记录'), id: 'ribbon-other', library: 'research', tags: ['示例/记录/归档'] },
    { ...createResearchNote('竖栏基础理论'), id: 'ribbon-foundation', library: 'foundation', tags: ['示例/理论'] },
  ];
  state.symbols = [createSymbolEntry({ name: '竖栏符号', notation: 'x', meaning: '虚构符号', slots: [], tags: ['示例'] }, 'ribbon-symbol')];
  state.terms = [{ id: 'ribbon-term', name: '竖栏术语', meaning: '虚构术语', aliases: [], tags: ['示例'] }];
  await page.addInitScript(({ state, english }) => {
    if (!sessionStorage.getItem('ribbon-seeded')) {
      localStorage.setItem('mewiki:research-notebook', JSON.stringify(state));
      localStorage.setItem('mewiki:research-notebook-sidebar-collapsed', 'false');
      localStorage.setItem('mewiki:research-notebook-outline-collapsed', 'false');
      sessionStorage.setItem('ribbon-seeded', 'true');
    }
    localStorage.setItem('mewiki:research-notebook-mode', 'read');
    localStorage.setItem('mewiki:locale', english ? 'en' : 'zh-CN');
  }, { state, english });
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: { libraries: [{ id: 'default', name: '竖栏测试库', directory: null }], contextDefaults: {} } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.route('**/api/mewiki/ai/settings', route => route.fulfill({ json: { revision: '0', defaultProviderId: 'ribbon', providers: [{ id: 'ribbon', name: '受控服务', baseUrl: 'http://127.0.0.1:9999/v1', model: 'ribbon-model', protocol: 'openai-chat', hasApiKey: false }] } }));
  page.on('pageerror', error => { throw error; });
  await page.goto('/');
  const panel = page.getByTestId('research-notebook');
  await expect(panel.getByLabel(english ? 'Note title' : '笔记标题', { exact: true })).toHaveValue('正在阅读的笔记');
  return panel;
}

test('starts and reloads without a preset button focus, then shows native feedback when tabbing to the bottom switch', async ({ page }) => {
  const panel = await setup(page);
  const left = panel.locator('.research-sidebar-footer');
  const collapse = left.getByRole('button', { name: '收起笔记左侧面板', exact: true });
  const expand = left.getByRole('button', { name: '展开笔记左侧面板', exact: true });
  await expect(collapse).toBeVisible();
  await expect(collapse).not.toBeFocused();
  await expect(collapse).toHaveCSS('outline-style', 'none');
  for (let index = 0; index < 12 && !(await collapse.evaluate(element => element === document.activeElement)); index++) await page.keyboard.press('Tab');
  await expect(collapse).toBeFocused();
  await expect(collapse).not.toHaveCSS('outline-style', 'none');
  await page.keyboard.press('Space');
  await expect(expand).toBeFocused();
  await page.reload();
  await expect(expand).toBeVisible();
  await expect(expand).not.toBeFocused();
  await expect(expand).toHaveCSS('outline-style', 'none');
  for (let index = 0; index < 12 && !(await expand.evaluate(element => element === document.activeElement)); index++) await page.keyboard.press('Tab');
  await expect(expand).toBeFocused();
  await expect(expand).not.toHaveCSS('outline-style', 'none');
});

test('uses one dotted category texture without changing it on hover, press or collapse', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const panel = await setup(page);
  const sidebar = panel.locator('#research-notebook-sidebar');
  const root = sidebar.locator('[data-tag-path="示例"] > button');
  const middle = sidebar.locator('[data-tag-path="示例/记录"] > button');
  const leaf = sidebar.locator('[data-tag-path="示例/记录/归档"] > button');
  const first = sidebar.getByRole('button', { name: '正在阅读的笔记', exact: true });
  const second = sidebar.getByRole('button', { name: '另一篇研究记录', exact: true });
  for (const [colorScheme, row, marker, gridLine] of [
    ['light', 'rgb(255, 255, 255)', 'rgb(1, 53, 124)', 'rgb(179, 194, 216)'],
    ['dark', 'rgb(29, 32, 36)', 'rgb(0, 169, 243)', 'rgb(65, 73, 83)'],
  ] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(sidebar).toHaveCSS('background-color', row);
    await expect(sidebar.locator('.research-note-list-tools')).toHaveCSS('background-color', row);
    await expect(leaf).toHaveCSS('background-image', /^url\("data:image\/svg\+xml/);
    const texture = await leaf.evaluate(node => getComputedStyle(node).backgroundImage);
    for (const cell of [root, middle, leaf]) {
      await expect(cell).toHaveCSS('background-color', row);
      await expect(cell).toHaveCSS('background-image', texture);
      await expect(cell).toHaveCSS('background-size', '6px 6px');
      await expect(cell).toHaveCSS('border-right-color', gridLine);
    }
    await leaf.hover();
    await expect(leaf).toHaveCSS('background-image', texture);
    await page.mouse.down();
    await expect(leaf).toHaveCSS('background-image', texture);
    await expect(leaf).toHaveCSS('filter', 'none');
    await page.mouse.up();
    await expect(leaf).toHaveAttribute('aria-expanded', 'false');
    await expect(leaf).toHaveCSS('background-image', texture);
    await expect(second).toBeHidden();
    await leaf.click();
    await expect(first).toHaveCSS('background-color', row);
    await expect(second).toHaveCSS('background-color', row);
    await second.hover();
    await expect(second).toHaveCSS('background-color', row);
    expect(await second.evaluate(node => getComputedStyle(node, '::before').content)).toBe('none');
    await page.mouse.down();
    await expect(second).toHaveCSS('background-color', row);
    await page.mouse.up();
    await expect(second).toHaveAttribute('aria-current', 'page');
    await expect(second).toHaveCSS('background-color', row);
    expect(await second.evaluate(node => getComputedStyle(node, '::before').backgroundColor)).toBe(marker);
    await first.click();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath(`category-${colorScheme}.png`) });
  }
});

for (const [colorScheme, surface, icon] of [
  ['light', 'rgb(255, 255, 255)', 'rgb(36, 40, 46)'],
  ['dark', 'rgb(29, 32, 36)', 'rgb(215, 220, 229)'],
] as const) test(`uses a brand blue fill only on selected sidebar tabs in ${colorScheme} mode`, async ({ page }, info) => {
  await page.emulateMedia({ colorScheme });
  const panel = await setup(page);
  const left = panel.locator('.research-notebook-mode-tabs');
  const outline = panel.locator('#research-note-outline');
  const header = outline.locator(':scope > header');
  const right = panel.locator('.research-sidebar-ribbon.is-right');
  const tab = left.getByRole('tab', { name: '研究记录', exact: true });
  const selectedFill = 'rgb(1, 53, 124)';
  const clearFill = 'rgba(0, 0, 0, 0)';
  await expect(header).toHaveCSS('background-color', surface);
  await expect(left).toHaveCSS('background-color', surface);
  await expect(tab).toHaveCSS('background-color', selectedFill);
  await expect(tab.locator('svg')).toHaveCSS('stroke', 'rgb(255, 255, 255)');
  await expect(tab.locator('svg')).toHaveCSS('width', '18px');
  await expect(tab.locator('svg')).toHaveCSS('stroke-width', '2px');
  await panel.getByRole('button', { name: '收起笔记左侧面板', exact: true }).click();
  await outline.getByRole('button', { name: '收起文章大纲', exact: true }).click();
  for (const bar of [left, right]) {
    await expect(bar).toHaveCSS('background-color', surface);
    const toggle = bar === left ? panel.locator('.research-notebook-sidebar-toggle') : right.locator('.research-outline-toggle');
    await toggle.hover();
    await expect(toggle).toHaveCSS('color', icon);
    await expect(toggle).toHaveCSS('background-color', clearFill);
    const barBox = (await bar.boundingBox())!;
    for (const glyph of await bar.locator(':scope > button[role=tab] > svg').all()) {
      const glyphBox = (await glyph.boundingBox())!;
      expect(Math.abs(glyphBox.x + glyphBox.width / 2 - barBox.x - barBox.width / 2)).toBeLessThan(0.5);
    }
  }
  const outlineTab = right.getByRole('tab', { name: '大纲', exact: true });
  const backlinksTab = right.getByRole('tab', { name: '反向链接', exact: true });
  await expect(outlineTab).toHaveCSS('background-color', selectedFill);
  await expect(backlinksTab.locator('svg')).toHaveCSS('stroke', icon);
  await backlinksTab.hover();
  await expect(backlinksTab).toHaveCSS('background-color', clearFill);
  await page.mouse.down();
  await expect(backlinksTab).toHaveCSS('background-color', clearFill);
  await page.mouse.up();
  await expect(outline).toBeVisible();
  await expect(header).toHaveCount(0);
  await expect(outline).toHaveCSS('background-color', surface);
  await expect(backlinksTab).toHaveCSS('background-color', selectedFill);
  await expect(outlineTab).toHaveCSS('background-color', clearFill);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath(`navigation-${colorScheme}.png`) });
  await backlinksTab.click();
  await expect(outline).toBeHidden();
});

test('separates pinned and temporary sidebars without adding layout gaps', async ({ page }) => {
  const panel = await setup(page);
  const left = panel.locator('.research-notebook-mode-tabs');
  const outline = panel.locator('#research-note-outline');
  const right = panel.locator('.research-sidebar-ribbon.is-right');
  const sidebar = panel.locator('#research-notebook-sidebar');
  const footer = panel.locator('.research-sidebar-footer');
  await expect(left).toHaveCSS('border-bottom-width', '0px');
  await expect(outline.locator('header')).toHaveCSS('border-bottom-width', '0px');
  await expect(outline).toHaveCSS('border-left-width', '1px');
  const leftDivider = panel.locator('.research-notebook-divider:not(.is-right)');
  expect(await leftDivider.evaluate(node => getComputedStyle(node, '::after').width)).toBe('1px');
  await footer.locator('.research-notebook-sidebar-toggle').click();
  await outline.getByRole('button', { name: '收起文章大纲', exact: true }).click();
  await expect(panel.locator('.research-sidebar-navigation')).toHaveCSS('box-shadow', /1px 0px 0px 0px$/);
  await expect(right).toHaveCSS('box-shadow', /-1px 0px 0px 0px$/);
  await left.getByRole('tab', { name: '研究记录', exact: true }).click();
  await expect(sidebar).toHaveCSS('border-left-width', '0px');
  await expect(sidebar).toHaveCSS('border-right-width', '1px');
  await expect(footer).toHaveCSS('border-top-width', '0px');
  const leftBox = (await left.boundingBox())!, sidebarBox = (await sidebar.boundingBox())!, panelBox = (await panel.boundingBox())!;
  expect(sidebarBox.x).toBe(leftBox.x + leftBox.width);
  expect(sidebarBox.y + sidebarBox.height).toBe(panelBox.y + panelBox.height);
  await right.getByRole('tab', { name: '大纲', exact: true }).click();
  await expect(outline).toHaveCSS('border-top-width', '0px');
  await expect(outline).toHaveCSS('border-right-width', '0px');
  await expect(outline).toHaveCSS('border-left-width', '1px');
  const rightBox = (await right.boundingBox())!, outlineBox = (await outline.boundingBox())!;
  expect(outlineBox.x + outlineBox.width).toBe(rightBox.x);
  expect(outlineBox.y).toBe(rightBox.y);
});

test('groups global actions in the left footer and removes the center toolbar bottom border', async ({ page }, info) => {
  const panel = await setup(page), header = panel.getByRole('toolbar', { name: '笔记管理', exact: true });
  const footer = panel.getByRole('toolbar', { name: '页面设置', exact: true });
  const language = footer.getByRole('button', { name: '界面语言', exact: true });
  const plugins = footer.getByRole('button', { name: '插件管理', exact: true });
  const settings = footer.getByRole('button', { name: '应用设置', exact: true });
  await expect(language).toBeVisible(); await expect(plugins).toBeVisible();
  expect((await plugins.boundingBox())!.x + (await plugins.boundingBox())!.width).toBeLessThanOrEqual((await settings.boundingBox())!.x);
  await expect(panel.getByRole('button', { name: /当前资料库.*切换资料库/ })).toHaveCount(1);
  for (const name of ['界面语言', '插件管理', '切换资料库']) await expect(header.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(header).toHaveCSS('border-bottom-width', '0px');
  await language.click(); await expect(page.getByRole('dialog', { name: '界面语言', exact: true })).toBeVisible();
  await expect(page.getByTestId('mewiki-settings-page')).toBeHidden(); await page.keyboard.press('Escape');
  await plugins.click(); await expect(page.getByRole('dialog', { name: '插件管理', exact: true })).toBeVisible();
  await expect(page.getByTestId('mewiki-settings-page')).toBeHidden(); await page.keyboard.press('Escape');
  await page.screenshot({ path: info.outputPath('workspace-actions.png') });
});

for (const english of [false, true]) test(`places double chevrons at the inner bottom edges and preserves keyboard focus${english ? ' at the tablet breakpoint in English' : ''}`, async ({ page }, info) => {
  if (english) await page.setViewportSize({ width: 720, height: 680 });
  const panel = await setup(page, english), left = panel.locator('.research-sidebar-footer');
  const outline = panel.locator('#research-note-outline');
  const collapseLeft = english ? 'Collapse note left panel' : '收起笔记左侧面板';
  const expandLeft = english ? 'Expand note left panel' : '展开笔记左侧面板';
  const collapseRight = english ? 'Collapse Outline' : '收起文章大纲';
  const expandRight = english ? 'Expand Outline' : '展开文章大纲';
  const leftToggle = left.locator('.research-notebook-sidebar-toggle');
  const fixedRightToggle = outline.locator(':scope > footer .research-outline-toggle');
  await expect(left.getByRole('button').last()).toHaveAccessibleName(collapseLeft);
  await expect(fixedRightToggle).toHaveAccessibleName(collapseRight);
  await expect(leftToggle.locator('.lucide-chevrons-left')).toBeVisible();
  await expect(fixedRightToggle.locator('.lucide-chevrons-right')).toBeVisible();
  const leftBarBox = (await left.boundingBox())!, leftBox = (await leftToggle.boundingBox())!;
  const rightBarBox = (await outline.locator(':scope > footer').boundingBox())!, rightBox = (await fixedRightToggle.boundingBox())!;
  expect(leftBarBox.x + leftBarBox.width - leftBox.x - leftBox.width).toBeLessThanOrEqual(8);
  expect(rightBox.x - rightBarBox.x).toBeLessThanOrEqual(8);
  await expect(panel.locator('.research-page-leading-actions, .research-page-trailing-actions')).toHaveCount(0);
  await expect(panel.getByRole('toolbar', { name: english ? 'Note management' : '笔记管理', exact: true }).locator('.research-notebook-sidebar-toggle, .research-outline-toggle')).toHaveCount(0);
  await left.getByRole('button', { name: collapseLeft, exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(leftToggle).toHaveAccessibleName(expandLeft);
  await expect(leftToggle.locator('.lucide-chevrons-right')).toBeVisible();
  await expect(leftToggle).toBeFocused();
  await fixedRightToggle.focus();
  await page.keyboard.press('Enter');
  const right = panel.locator('.research-sidebar-ribbon.is-right');
  const ribbonToggle = right.locator('.research-outline-toggle');
  await expect(ribbonToggle).toHaveAccessibleName(expandRight);
  await expect(ribbonToggle.locator('.lucide-chevrons-left')).toBeVisible();
  await expect(ribbonToggle).toBeFocused();
  const ribbonBox = (await right.boundingBox())!, toggleBox = (await ribbonToggle.boundingBox())!;
  expect(ribbonBox.y + ribbonBox.height - toggleBox.y - toggleBox.height).toBeLessThanOrEqual(4);
  await right.getByRole('tab', { name: english ? 'Outline' : '大纲', exact: true }).click();
  await expect(outline).toBeVisible();
  await expect(outline.locator(':scope > header')).toHaveCount(0);
  await ribbonToggle.press('Enter');
  await expect(right).toHaveCount(0);
  await expect(fixedRightToggle).toBeFocused();
  await expect(fixedRightToggle).toHaveAccessibleName(collapseRight);
  await page.keyboard.press('Escape');
  await expect(ribbonToggle).toBeFocused();
  await ribbonToggle.press('Space');
  await expect(fixedRightToggle).toBeFocused();
  await leftToggle.press('Enter');
  await expect(leftToggle).toHaveAccessibleName(collapseLeft);
  await expect(leftToggle).toBeFocused();
  await page.screenshot({ path: info.outputPath(english ? 'panel-switches-tablet.png' : 'panel-switches-desktop.png') });
});

test('keeps ribbon switches reachable during narrow AI review without copying them into its toolbar', async ({ page }, info) => {
  const panel = await setup(page);
  await page.evaluate(() => {
    localStorage.setItem('mewiki:research-notebook-sidebar-collapsed', 'true');
    localStorage.setItem('mewiki:research-notebook-outline-collapsed', 'true');
  });
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('mewiki:research-notebook')!));
  const proposal = createNoteProposal(state, 'default', { operation: 'replace-text', noteId: 'ribbon-source', blockId: 'ribbon-text', content: '新的审阅正文。' });
  await seedReviewSession(page, { ...createAiSession('default'), proposals: [proposal] });
  await page.reload();
  const ai = await openAiWorkspace(page); await expandAiProposalCards(ai);
  await ai.getByRole('button', { name: '查看修改', exact: true }).click();
  await ai.getByRole('button', { name: '嵌入右侧栏', exact: true }).click();
  await expect(ai.locator(':scope > footer .research-outline-toggle')).toHaveAccessibleName('收起AI 工作区');
  await expect(panel.locator('.research-outline-toggle')).toHaveCount(1);
  await panel.getByRole('button', { name: '收起AI 工作区', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 680 });
  const review = page.getByTestId('mewiki-ai-review');
  const left = panel.locator('.research-mobile-left-toggle'), right = panel.locator('.research-mobile-right-toggle');
  await expect(review).toBeVisible();
  await expect(review.locator('.research-mobile-left-toggle, .research-mobile-right-toggle')).toHaveCount(0);
  for (const control of [left, right]) {
    await expect(control).toBeVisible(); await expect(control).toBeEnabled();
    await control.focus(); await expect(control).toBeFocused();
  }
  await right.click();
  await panel.getByRole('tab', { name: '大纲', exact: true }).click();
  await expect(panel.locator('#research-note-outline')).toBeVisible();
  await page.keyboard.press('Escape'); await expect(right).toBeFocused();
  await left.click();
  await expect(panel.locator('#research-notebook-sidebar')).toBeVisible();
  await page.keyboard.press('Escape'); await expect(left).toBeFocused();
  await page.screenshot({ path: info.outputPath('panel-switches-ai-review-phone.png') });
});

test('keeps left categories in a vertical ribbon and opens a temporary panel without resizing the article', async ({ page }, info) => {
  const panel = await setup(page);
  await panel.getByRole('button', { name: '收起笔记左侧面板', exact: true }).click();
  const tabs = panel.getByRole('tablist', { name: '科研笔记视图', exact: true });
  await expect(tabs).toHaveAttribute('aria-orientation', 'vertical');
  expect((await tabs.boundingBox())!.width).toBe(44);
  await expect(tabs.locator('img')).toBeHidden();
  const article = panel.locator('.research-reading-rail'), before = (await article.boundingBox())!;
  for (const [name, id] of [['符号', 'research-dictionary-sidebar'], ['术语', 'research-term-dictionary-sidebar'], ['基础理论', 'research-notebook-sidebar'], ['研究记录', 'research-notebook-sidebar'], ['理论地图', 'research-theory-sidebar']]) {
    await tabs.getByRole('tab', { name, exact: true }).click();
    await expect(panel.locator(`#${id}`)).toBeVisible();
    await expect(panel.getByLabel('笔记标题', { exact: true })).toHaveValue('正在阅读的笔记');
    expect((await article.boundingBox())!.width).toBe(before.width);
  }
  await tabs.getByRole('tab', { name: '研究记录', exact: true }).click();
  await panel.getByLabel('搜索研究笔记', { exact: true }).fill('另一篇');
  await panel.locator('#research-notebook-sidebar').getByRole('button', { name: '另一篇研究记录', exact: true }).click();
  await expect(panel.getByLabel('笔记标题', { exact: true })).toHaveValue('另一篇研究记录');
  await expect(panel.locator('#research-notebook-sidebar')).toBeHidden();
  await expect(tabs.getByRole('tab', { name: '研究记录', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await tabs.getByRole('tab', { name: '研究记录', exact: true }).click();
  await expect(panel.getByLabel('搜索研究笔记', { exact: true })).toHaveValue('另一篇');
  await page.keyboard.press('Escape');
  await expect(tabs.getByRole('tab', { name: '研究记录', exact: true })).toBeFocused();
  await expect(panel.locator('#research-notebook-sidebar')).toBeHidden();
  await tabs.getByRole('tab', { name: '研究记录', exact: true }).press('ArrowUp');
  await expect(tabs.getByRole('tab', { name: '基础理论', exact: true })).toBeFocused();
  await expect(panel.locator('#research-notebook-sidebar')).toBeVisible();
  await page.screenshot({ path: info.outputPath('workspace-left-ribbon.png') });
});

test('uses only the right ribbon to switch temporary outline, backlinks and recipe panels', async ({ page }, info) => {
  const panel = await setup(page);
  await panel.getByRole('button', { name: '收起笔记左侧面板', exact: true }).click();
  await panel.getByRole('button', { name: '收起文章大纲', exact: true }).click();
  const ribbon = panel.locator('.research-sidebar-ribbon.is-right');
  await expect(ribbon).toBeVisible(); await expect(ribbon).toHaveAttribute('aria-orientation', 'vertical');
  const overlay = panel.locator('#research-note-outline');
  const article = panel.locator('.research-reading-rail'), before = (await article.boundingBox())!;
  await ribbon.getByRole('tab', { name: '大纲', exact: true }).click();
  await expect(overlay).toBeVisible();
  await expect(overlay.locator(':scope > header')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /导航标题/ })).toBeVisible();
  expect((await article.boundingBox())!.width).toBe(before.width);
  await ribbon.getByRole('tab', { name: '变量配方', exact: true }).click();
  await expect(overlay.getByRole('tabpanel', { name: '变量配方', exact: true })).toBeVisible();
  await expect(overlay.locator(':scope > header')).toHaveCount(0);
  await ribbon.getByRole('tab', { name: '反向链接', exact: true }).click();
  await expect(panel.getByRole('navigation', { name: '引用当前笔记的笔记', exact: true })).toBeVisible();
  await page.keyboard.press('Escape'); await expect(ribbon.getByRole('tab', { name: '反向链接', exact: true })).toBeFocused();
  await expect(panel.locator('#research-note-outline')).toBeHidden();
  await ribbon.getByRole('tab', { name: '反向链接', exact: true }).click();
  await panel.locator('.research-note-scroll').click({ position: { x: 15, y: 100 } });
  await expect(panel.locator('#research-note-outline')).toBeHidden();
  expect((await article.boundingBox())!.x).toBe(before.x);
  await page.screenshot({ path: info.outputPath('workspace-both-ribbons.png') });
});

test('keeps the right outline scrollable with a clear scrollbar lane and no horizontal spill', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await setup(page);
  await page.evaluate(() => {
    const key = 'mewiki:research-notebook';
    const state = JSON.parse(localStorage.getItem(key)!);
    const note = state.notes.find((entry: { id: string }) => entry.id === 'ribbon-source');
    for (let index = 0; index < 30; index++) {
      note.blocks.push({ id: `scroll-heading-${index}`, type: 'heading', level: 3, text: `章节 ${index} ${'LongHeading'.repeat(5)}` });
    }
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.setViewportSize({ width: 390, height: 520 });
  await page.reload();
  await page.locator('.research-mobile-right-toggle').click();
  const outline = page.locator('#research-note-outline');
  const list = outline.getByRole('navigation', { name: '文章标题', exact: true });
  await expect(list).toHaveCSS('scrollbar-width', 'thin');
  await expect(list).toHaveCSS('scrollbar-gutter', 'stable');
  await expect(list).toHaveCSS('scrollbar-color', 'rgb(179, 194, 216) rgba(0, 0, 0, 0)');
  const first = list.getByRole('button').first();
  const last = list.getByRole('button').last();
  const firstBox = (await first.boundingBox())!, listBox = (await list.boundingBox())!;
  expect(listBox.x + listBox.width - firstBox.x - firstBox.width).toBeGreaterThanOrEqual(6);
  expect(await list.evaluate(element => element.scrollHeight > element.clientHeight && element.scrollWidth <= element.clientWidth)).toBe(true);
  await list.hover();
  await page.mouse.wheel(0, 5000);
  await expect(last).toBeInViewport();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(list).toHaveCSS('scrollbar-color', 'rgb(73, 85, 105) rgba(0, 0, 0, 0)');
  await page.screenshot({ path: info.outputPath('outline-scrollbar-dark.png') });
});

test('uses the full phone width and closes floating sidebars after navigating or tapping outside', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 640 });
  const panel = await setup(page);
  const left = panel.locator('.research-mobile-left-toggle'), right = panel.locator('.research-mobile-right-toggle');
  const list = panel.locator('#research-notebook-sidebar'), outline = panel.locator('#research-note-outline');
  const article = panel.locator('.research-reading-rail');
  await expect(list).toBeHidden();
  await expect(outline).toBeHidden();
  await expect(panel.locator('.research-sidebar-ribbon:visible')).toHaveCount(0);
  await expect(left).toBeInViewport(); await expect(right).toBeInViewport();
  const leftBox = (await left.boundingBox())!, rightBox = (await right.boundingBox())!;
  expect(leftBox.x).toBeLessThan(16);
  expect(390 - rightBox.x - rightBox.width).toBeLessThan(16);
  expect(Math.abs(leftBox.y - rightBox.y)).toBeLessThan(2);
  expect(leftBox.y).toBeLessThan(44);
  await expect(article).toHaveCSS('width', '390px');
  await page.screenshot({ path: info.outputPath('phone-reading.png') });
  await left.click();
  await expect(page.getByTestId('mewiki-ai-launcher')).toBeHidden();
  await expect(list).toBeVisible();
  await expect(panel.locator('.research-notebook-mode-tabs')).toHaveAttribute('aria-orientation', 'horizontal');
  await expect(article).toHaveCSS('width', '390px');
  await right.click();
  await expect(list).toBeHidden(); await expect(outline).toBeVisible();
  await expect(article).toHaveCSS('width', '390px');
  expect(await panel.locator('.research-notebook-layout').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('workspace-ribbons-phone.png') });
  await outline.getByRole('button', { name: /导航标题/ }).click();
  await expect(outline).toBeHidden();
  await right.click();
  await expect(outline).toBeVisible();
  await page.mouse.click(8, 300);
  await expect(outline).toBeHidden();
  await expect(page.getByTestId('mewiki-ai-launcher')).toBeVisible();
  await left.click();
  await list.getByRole('button', { name: '另一篇研究记录', exact: true }).click();
  await expect(panel.getByLabel('笔记标题', { exact: true })).toHaveValue('另一篇研究记录');
  await expect(list).toBeHidden();
  await expect(article).toHaveCSS('width', '390px');
});

test('preserves independent desktop sidebar preferences across mobile navigation and reload', async ({ page }) => {
  const panel = await setup(page);
  const list = panel.locator('#research-notebook-sidebar'), outline = panel.locator('#research-note-outline');
  await panel.getByRole('button', { name: '收起文章大纲', exact: true }).click();
  await page.setViewportSize({ width: 719, height: 640 });
  const left = panel.locator('.research-mobile-left-toggle'), right = panel.locator('.research-mobile-right-toggle');
  await expect(left).toBeVisible(); await expect(right).toBeVisible();
  await expect(list).toBeHidden(); await expect(outline).toBeHidden();
  await left.click();
  await expect(list).toBeVisible();
  await right.click();
  await expect(outline).toBeVisible();
  await page.reload();
  await expect(left).toBeVisible(); await expect(right).toBeVisible();
  await expect(list).toBeHidden(); await expect(outline).toBeHidden();
  await page.setViewportSize({ width: 720, height: 640 });
  await expect(left).toBeHidden(); await expect(right).toBeHidden();
  await expect(list).toBeVisible(); await expect(outline).toBeHidden();
  await expect(panel.locator('.research-sidebar-ribbon.is-right')).toHaveAttribute('aria-orientation', 'vertical');
});

test('opens the docked assistant from the right ribbon without recreating its input', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const panel = await setup(page), ai = await openAiWorkspace(page);
  const input = ai.getByLabel('任务要求', { exact: true }); await input.fill('竖栏切换保留草稿');
  await input.evaluate(element => element.dataset.ribbonIdentity = 'same-input');
  await ai.getByRole('button', { name: '嵌入右侧栏', exact: true }).click();
  await expect(ai.locator('header.mewiki-ai-floating-toolbar')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(ai.getByRole('tab', { name: '智能助理', exact: true })).toHaveCSS('background-color', 'rgb(1, 53, 124)');
  await panel.getByRole('button', { name: '收起AI 工作区', exact: true }).first().click();
  const right = panel.locator('.research-sidebar-ribbon.is-right');
  const assistantTab = right.getByRole('tab', { name: '智能助理', exact: true });
  await right.getByRole('tab', { name: '智能助理', exact: true }).click();
  await expect(ai).toBeVisible(); await expect(input).toHaveValue('竖栏切换保留草稿'); await expect(input).toHaveAttribute('data-ribbon-identity', 'same-input');
  await expect(ai.locator('header.mewiki-ai-floating-toolbar')).toHaveCount(0);
  await expect(ai.getByRole('tabpanel', { name: '智能助理', exact: true })).toBeVisible();
  await expect(assistantTab).toHaveCSS('background-color', 'rgb(1, 53, 124)');
  await expect(assistantTab).toHaveCSS('color', 'rgb(255, 255, 255)');
  const frame = (await ai.boundingBox())!, ribbon = (await right.boundingBox())!;
  expect(frame.x + frame.width).toBeLessThanOrEqual(ribbon.x);
  await right.getByRole('tab', { name: '大纲', exact: true }).click(); await expect(ai).toBeHidden();
  await right.getByRole('tab', { name: '智能助理', exact: true }).click(); await expect(input).toHaveValue('竖栏切换保留草稿');
  await page.screenshot({ path: info.outputPath('workspace-ribbon-ai.png') });
  await input.focus(); await input.press('Escape');
  await expect(ai).toBeHidden(); await expect(right.getByRole('tab', { name: '智能助理', exact: true })).toBeFocused();
  await right.getByRole('button', { name: '展开AI 工作区', exact: true }).click();
  await expect(ai.getByRole('button', { name: '切换为浮窗', exact: true })).toBeVisible();
  await expect(input).toHaveAttribute('data-ribbon-identity', 'same-input');
});

test('navigates symbols, terms, foundations, maps and the manual from the collapsed left edge', async ({ page }) => {
  const panel = await setup(page), tabs = panel.locator('.research-notebook-mode-tabs');
  await runNotebookAction(panel, '使用手册');
  await panel.getByRole('button', { name: '收起笔记左侧面板', exact: true }).click();
  for (const [tab, sidebar, item] of [
    ['符号', 'research-dictionary-sidebar', '竖栏符号'], ['术语', 'research-term-dictionary-sidebar', '竖栏术语'],
    ['基础理论', 'research-notebook-sidebar', '竖栏基础理论'], ['理论地图', 'research-theory-sidebar', '打开地图 全局地图'],
    ['使用手册', 'research-manual-sidebar', '界面与阅读'],
  ]) {
    await tabs.getByRole('tab', { name: tab, exact: true }).click();
    const list = panel.locator(`#${sidebar}`); await expect(list).toBeVisible();
    await list.getByRole('button', { name: item, exact: true }).click();
    await expect(list).toBeHidden();
    await expect(tabs.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-expanded', 'false');
    await expect(panel.locator('.research-reading-rail .research-notebook-sidebar-toggle, .research-symbol-pane .research-notebook-sidebar-toggle, .research-notebook-editor .research-notebook-sidebar-toggle')).toHaveCount(0);
    if (tab === '符号') await expect(panel.locator('#research-note-outline > footer .research-outline-toggle')).toHaveAccessibleName('收起反向链接');
  }
  await expect(panel.getByLabel('笔记标题', { exact: true })).toHaveValue('界面与阅读');
});

test('keeps phone tools at the bottom of the overlay while filtering and using quick settings', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 640 });
  const panel = await setup(page), tabs = panel.locator('.research-notebook-mode-tabs');
  const left = panel.locator('.research-mobile-left-toggle');
  const list = panel.locator('#research-notebook-sidebar');
  const footer = panel.getByRole('toolbar', { name: '页面设置', exact: true });
  const language = footer.getByRole('button', { name: '界面语言', exact: true });
  await expect(list).toBeHidden(); await expect(footer).toBeHidden();
  await left.click();
  await expect(list).toBeVisible();
  await expect(footer).toHaveAttribute('aria-orientation', 'horizontal');
  await expect(footer.locator('.research-notebook-sidebar-toggle')).toBeHidden();
  const tabBox = (await tabs.boundingBox())!, listBox = (await list.boundingBox())!, footerBox = (await footer.boundingBox())!;
  expect(tabBox.y + tabBox.height).toBeLessThanOrEqual(listBox.y + 1);
  expect(listBox.y + listBox.height).toBeLessThanOrEqual(footerBox.y + 1);
  for (const button of await footer.getByRole('button').all()) await expect(button).toBeInViewport();
  await language.click();
  await expect(page.getByRole('dialog', { name: '界面语言', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(language).toBeFocused();
  await list.getByRole('button', { name: '全部折叠分类', exact: true }).click();
  await expect(list).toBeVisible(); await expect(list.locator('[data-research-choice]:visible')).toHaveCount(0);
  await list.getByRole('button', { name: '全部展开分类', exact: true }).click();
  await list.getByLabel('搜索研究笔记', { exact: true }).fill('另一篇');
  await expect(list.getByRole('button', { name: '另一篇研究记录', exact: true })).toBeVisible();
  expect(await footer.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  for (const name of ['界面语言', '插件管理', '应用设置']) await expect(footer.getByRole('button', { name, exact: true })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('workspace-ribbon-footer-phone.png') });
  await language.click();
  await expect(page.getByRole('dialog', { name: '界面语言', exact: true })).toBeVisible();
  await page.keyboard.press('Escape'); await expect(list).toBeVisible();
  await page.keyboard.press('Escape'); await expect(list).toBeHidden();
  await expect(footer).toBeHidden();
  await left.click(); await expect(list).toBeVisible();
});

test('localizes both ribbons and shows recipes without moving the note', async ({ page }, info) => {
  const panel = await setup(page, true);
  await panel.getByRole('button', { name: 'Collapse note left panel', exact: true }).click();
  await panel.getByRole('button', { name: 'Collapse Outline', exact: true }).click();
  const right = panel.locator('.research-sidebar-ribbon.is-right');
  await right.getByRole('tab', { name: 'Variable recipe', exact: true }).click();
  await expect(panel.locator('#research-note-recipe-panel')).toBeVisible();
  await expect(panel.locator('#research-note-recipe-panel')).toContainText('No variable selected.');
  await expect(panel.getByLabel('Note title', { exact: true })).toHaveValue('正在阅读的笔记');
  await page.screenshot({ path: info.outputPath('workspace-ribbon-english.png') });
});

test('continues the same AI task while its edge preview is hidden and reopened', async ({ page }) => {
  const panel = await setup(page), ai = await openAiWorkspace(page); let requests = 0, release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/mewiki/ai/chat', async route => {
    requests++; await pending;
    await route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'done', result: { message: { role: 'assistant', content: '临时面板隐藏期间完成的回复' }, usage: { inputTokens: 1, outputTokens: 1 } } }) + '\n' }).catch(() => {});
  });
  try {
    const input = ai.getByLabel('任务要求', { exact: true });
    await input.fill('在侧栏切换时完成此任务'); await ai.getByRole('button', { name: '发送消息', exact: true }).click();
    await expect.poll(() => requests).toBe(1); await input.fill('保留的后续问题');
    await ai.getByRole('button', { name: '嵌入右侧栏', exact: true }).click();
    await panel.getByRole('button', { name: '收起AI 工作区', exact: true }).first().click();
    const ribbon = panel.locator('.research-sidebar-ribbon.is-right');
    await ribbon.getByRole('tab', { name: '智能助理', exact: true }).click();
    await expect(ai.getByRole('button', { name: '停止任务', exact: true })).toBeVisible();
    await ribbon.getByRole('tab', { name: '大纲', exact: true }).click(); await expect(ai).toBeHidden();
    release(); await ribbon.getByRole('tab', { name: '智能助理', exact: true }).click();
    await expect(ai.getByText('临时面板隐藏期间完成的回复', { exact: true })).toBeVisible();
    await expect(input).toHaveValue('保留的后续问题'); expect(requests).toBe(1);
  } finally { release(); }
});
