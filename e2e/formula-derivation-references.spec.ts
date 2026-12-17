import { expect, test, type Page } from '@playwright/test';
import { runNotebookAction } from './helpers/researchNotebook.ts';

async function seed(page: Page, withReferences = false) {
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.goto('/');
  await expect(page.getByTestId('research-notebook')).toBeVisible();
  await page.evaluate(referenced => {
    const key = 'mewiki:research-notebook';
    const state = JSON.parse(localStorage.getItem(key)!);
    const now = new Date().toISOString();
    const note = (id: string, title: string, blocks: unknown[]) => ({
      id, title, blocks, createdAt: now, updatedAt: now, library: 'research', reviewStatus: 'pending', tags: [],
    });
    state.notes = [
      note('proof', '推导示例', [{
        id: 'result', type: 'formula', tex: 'y=x^2', caption: '计算结果',
        ...(referenced && { derivationReferences: [{ title: '平方恒等式', sourceNoteId: 'source', blockIds: ['definition', 'identity'] }] }),
      }]),
      note('source', '基础定理', [
        { id: 'definition', type: 'callout', title: '定理', tone: 'info', text: '设变量为实数。' },
        { id: 'skip', type: 'paragraph', text: '无关的段落' },
        { id: 'identity', type: 'formula', tex: 'x^2=x\\cdot x', caption: '平方定义' },
      ]),
      note('rules', '运算规则', [{ id: 'rule', type: 'paragraph', text: '代入自变量。' }]),
    ];
    state.view = 'notes';
    state.activeNoteId = 'proof';
    state.librarySelections = { research: 'proof' };
    state.noteFilters = { query: '', tag: '', status: 'all' };
    localStorage.setItem(key, JSON.stringify(state));
    localStorage.setItem('mewiki:research-notebook-mode', 'edit');
    localStorage.setItem('mewiki:research-notebook-outline-collapsed', 'true');
  }, withReferences);
  await page.reload();
  const formula = page.locator('[data-block-id="result"]');
  await expect(formula).toContainText('计算结果');
  const settings = page.getByRole('dialog', { name: '公式设置', exact: true });
  const openSettings = async () => {
    await formula.getByText('计算结果', { exact: true }).click();
    await formula.getByRole('button', { name: '公式设置', exact: true }).click();
    await expect(settings).toBeVisible();
  };
  return {
    formula, settings, openSettings,
    picker: page.getByTestId('formula-derivation-picker'),
    link: formula.getByRole('button', { name: '平方恒等式', exact: true }),
    preview: page.getByRole('dialog', { name: '平方恒等式', exact: true }),
  };
}

test('saves several named sources, previews selected blocks in source order and opens the original in reading mode', async ({ page }) => {
  const { formula, openSettings, settings, picker, link, preview } = await seed(page);
  await openSettings();
  const add = settings.getByRole('button', { name: '添加推导依据', exact: true });
  await add.click();
  await picker.getByRole('option', { name: /推导示例/ }).click();
  await expect(picker.getByLabel('选择内容 1', { exact: true })).toBeDisabled();
  await picker.getByLabel('搜索来源笔记').fill('基础');
  await picker.getByRole('option', { name: /基础定理/ }).click();
  await picker.getByLabel('选择内容 3', { exact: true }).check();
  await picker.getByLabel('选择内容 1', { exact: true }).check();
  await picker.getByRole('button', { name: '确认选择' }).click();
  const title = settings.getByLabel('依据标题 1', { exact: true });
  await expect(title).toHaveValue('基础定理');
  await title.fill('  ');
  await settings.getByRole('button', { name: '保存设置' }).click();
  await expect(settings.getByRole('alert')).toContainText('请填写推导依据标题');
  await title.fill('平方恒等式');
  await add.click();
  await picker.getByRole('option', { name: /运算规则/ }).click();
  await picker.getByLabel('选择内容 1', { exact: true }).check();
  await picker.getByRole('button', { name: '确认选择' }).click();
  await settings.getByLabel('依据标题 2', { exact: true }).fill('代入规则');
  await settings.getByRole('button', { name: '保存设置' }).click();
  await expect(link).toBeVisible();
  await page.reload();
  await runNotebookAction(page.getByTestId('research-notebook'), '切换为只读模式');
  await link.click();
  await expect(preview).toContainText(/设变量为实数。.*平方定义/s);
  await expect(preview).not.toContainText('无关的段落');
  await expect(preview.locator('.katex')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await expect(link).toBeFocused();
  const second = formula.getByRole('button', { name: '代入规则', exact: true });
  await second.click();
  const rule = page.getByRole('dialog', { name: '代入规则', exact: true });
  await expect(rule).toContainText('代入自变量。');
  await second.click();
  await expect(rule).toBeHidden();
  await page.setViewportSize({ width: 400, height: 500 });
  await link.click();
  await expect(preview).toBeInViewport({ ratio: 1 });
  await preview.getByRole('button', { name: '打开来源' }).click();
  await expect(page.getByRole('region', { name: '阅读笔记 基础定理' }).locator('[data-block-id="definition"]')).toBeInViewport();
});

test('keeps a live preview in sync, repairs a missing range, cancels drafts and removes a saved reference', async ({ page, context }) => {
  const { openSettings, settings, picker, link, preview } = await seed(page, true);
  await link.click();
  await expect(preview).toContainText('平方定义');
  const other = await context.newPage();
  await other.goto('/');
  await other.evaluate(() => {
    const key = 'mewiki:research-notebook';
    const state = JSON.parse(localStorage.getItem(key)!);
    const source = state.notes.find((note: { id: string }) => note.id === 'source');
    source.blocks[0].text = '修订后的定理';
    source.blocks.pop();
    localStorage.setItem(key, JSON.stringify(state));
  });
  await expect(preview).toContainText('修订后的定理');
  await expect(preview).toContainText(/已删除|已失效|已移除/);
  await other.close();
  await page.getByLabel('笔记标题', { exact: true }).click();
  await expect(preview).toBeHidden();
  await openSettings();
  const modify = settings.getByRole('button', { name: '修改依据范围 1', exact: true });
  await modify.click();
  await picker.getByRole('button', { name: '取消', exact: true }).click();
  await modify.click();
  const missing = picker.getByLabel('移除失效内容 identity');
  await missing.click();
  await expect(missing).toHaveCount(0);
  await picker.getByLabel('选择内容 2', { exact: true }).check();
  await picker.getByRole('button', { name: '确认选择' }).click();
  const save = settings.getByRole('button', { name: '保存设置' });
  await save.click();
  await link.click();
  await expect(preview).toContainText('无关的段落');
  await expect(preview).not.toContainText(/已删除|已失效|已移除/);
  await page.keyboard.press('Escape');
  await openSettings();
  const remove = settings.getByRole('button', { name: '移除推导依据 1', exact: true });
  await remove.click();
  await settings.getByRole('button', { name: '取消', exact: true }).click();
  await expect(link).toBeVisible();
  await openSettings();
  await remove.click();
  await save.click();
  await expect(link).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('计算结果', { exact: true })).toBeVisible();
  await expect(link).toHaveCount(0);
});
