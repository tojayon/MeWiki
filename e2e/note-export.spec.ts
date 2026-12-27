import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createResearchNote } from '../src/domain/researchNotebook.ts';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { runNotebookAction } from './helpers/researchNotebook.ts';

async function openNote(page: Page) {
  const note = { ...createResearchNote('测量:结果?'), id: 'check-export', blocks: [
    { type: 'paragraph' as const, id: 'first', text: '结果 ABC 123。' },
  ] };
  await page.addInitScript(snapshot => {
    localStorage.setItem('mewiki:research-notebook', JSON.stringify(snapshot));
    localStorage.setItem('mewiki:locale', 'zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode', 'edit');
  }, { ...createNotebookFixture(), open: true, view: 'notes', notes: [note], activeNoteId: note.id });
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: { libraries: [{ id: 'default', name: '默认资料库', directory: null }], contextDefaults: {} } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.goto('/?page=research-notebook');
  await expect(page.getByText('结果 ABC 123。', { exact: true })).toBeVisible();
  return page.getByTestId('research-notebook');
}

test('desktop prompts from the menu and confirms the actual file after writing', async ({ page }) => {
  const panel = await openNote(page);
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-mewiki-desktop', '');
    Object.defineProperty(window, 'showSaveFilePicker', { value: async (options: { suggestedName: string }) => {
      document.body.dataset.suggested = options.suggestedName;
      const file = await (await navigator.storage.getDirectory()).getFileHandle('实际名称.md', { create: true });
      return file;
    } });
  });
  await runNotebookAction(panel, '导出 Markdown');
  await expect(page.locator('body')).toHaveAttribute('data-suggested', '测量-结果-.md', { timeout: 3000 });
  await expect(panel.getByRole('status').filter({ hasText: '实际名称.md' })).toBeVisible();
  const markdown = await page.evaluate(async () => {
    const file = await (await navigator.storage.getDirectory()).getFileHandle('实际名称.md');
    return (await file.getFile()).text();
  });
  expect(markdown).toContain('结果 ABC 123。');
});

test('desktop cancel and write failure never trigger a second download', async ({ page }) => {
  const panel = await openNote(page);
  const downloads: string[] = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-mewiki-desktop', '');
    let cancel = true;
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
      if (cancel) {
        cancel = false;
        throw new DOMException('cancel', 'AbortError');
      }
      return { name: 'test.md', createWritable: () => { throw new DOMException('denied', 'NotAllowedError'); } };
    } });
  });
  await runNotebookAction(panel, '导出 Markdown');
  await expect(panel.getByRole('status').filter({ hasText: '已取消导出' })).toBeVisible();
  await runNotebookAction(panel, '导出 Markdown');
  await expect(panel.getByRole('alert').filter({ hasText: '导出失败' })).toBeVisible();
  expect(downloads).toEqual([]);
});

test('browser still downloads a readable Markdown file', async ({ page }) => {
  const panel = await openNote(page);
  const count = panel.getByTestId('research-note-word-count');
  await expect(count).toHaveText('4 字');
  const block = page.locator('[data-block-id="first"]').first();
  await block.getByText('结果 ABC 123。', { exact: true }).click();
  const editor = block.locator('[contenteditable="true"]');
  await expect(editor).toBeFocused();
  await editor.press('End');
  await page.keyboard.insertText('新增');
  await expect(count).toHaveText('6 字');
  await expect(editor).toBeFocused();
  const pending = page.waitForEvent('download');
  await runNotebookAction(panel, '导出 Markdown');
  const download = await pending;
  expect(download.suggestedFilename()).toBe('测量-结果-.md');
  expect(await readFile(await download.path(), 'utf8')).toContain('结果 ABC 123。新增');
  await expect(count).toHaveText('6 字');
  await page.setViewportSize({ width: 420, height: 640 });
  await expect(count).toBeInViewport();
});

test('desktop writes the ZIP to the selected file and releases the staged archive', async ({ page }) => {
  const panel = await openNote(page);
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-mewiki-desktop', '');
    Object.defineProperty(window, 'showSaveFilePicker', { value: async ({ suggestedName }: { suggestedName: string }) => {
      return (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true });
    } });
  });
  await runNotebookAction(panel, '导出 Markdown 与附件');
  await expect(panel.getByRole('status').filter({ hasText: '测量-结果-.zip' })).toBeVisible();
  const header = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('测量-结果-.zip');
    return (await handle.getFile()).slice(0, 2).text();
  });
  expect(header).toBe('PK');
});

test('desktop without a picker waits for the matching download receipt', async ({ page }) => {
  const panel = await openNote(page);
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-mewiki-desktop', '');
    document.documentElement.setAttribute('data-mewiki-backup-progress', '');
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
    HTMLAnchorElement.prototype.click = function () {
      document.body.dataset.downloadId = this.href.split('/').at(-1);
      window.dispatchEvent(new CustomEvent('mewiki-backup-download', { detail: { id: 'unrelated', state: 'complete' } }));
    };
  });
  await runNotebookAction(panel, '导出 Markdown');
  await expect(panel.getByRole('status').filter({ hasText: '正在导出' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mewiki-backup-download', {
    detail: { id: document.body.dataset.downloadId, state: 'complete' },
  })));
  await expect(panel.getByRole('status').filter({ hasText: '笔记已保存到下载目录' })).toBeVisible();
});
