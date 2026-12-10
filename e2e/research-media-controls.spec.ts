import { expect, test } from '@playwright/test';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { createResearchNote } from '../src/domain/researchNotebook.ts';
import { enableNotebookEditing, runNotebookAction } from './helpers/researchNotebook.ts';

const imageUrl = 'https://media.example.test/layout.svg';

test('keeps image controls in a side rail in edit and reading modes', async ({ page }, testInfo) => {
  const state = createNotebookFixture();
  const note = {
    ...createResearchNote('图片控件布局'),
    id: 'media-controls-note',
    blocks: [{
      id: 'media-controls-image',
      type: 'media' as const,
      kind: 'image' as const,
      source: { type: 'url' as const, url: imageUrl },
      alt: '布局示例',
    }],
  };
  state.notes = [note];
  state.activeNoteId = note.id;
  state.view = 'notes';
  state.open = true;
  await page.route(imageUrl, route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#dce8f4"/></svg>',
  }));
  await page.addInitScript(snapshot => {
    localStorage.setItem('mewiki:research-notebook', JSON.stringify(snapshot));
    localStorage.setItem('mewiki:locale', 'zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode', 'read');
    localStorage.setItem('mewiki:research-notebook-sidebar-collapsed', 'true');
    localStorage.setItem('mewiki:research-notebook-outline-collapsed', 'true');
  }, state);
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: { libraries: [{ id: 'default', name: '布局测试库', directory: null }], contextDefaults: {} } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.goto('/');
  const notebook = page.getByTestId('research-notebook');
  await enableNotebookEditing(notebook);
  const block = notebook.locator('[data-block-id="media-controls-image"]');
  const image = block.locator('.research-media-visual img');
  const toolbar = block.locator('.research-media-toolbar');
  await expect(image).toBeVisible();
  await expect(toolbar).toHaveCSS('flex-direction', 'column');
  await expect(toolbar).toHaveCSS('opacity', '0');
  let imageBounds = (await image.boundingBox())!;
  let toolbarBounds = (await toolbar.boundingBox())!;
  const figureBounds = (await block.locator('.research-media-block').boundingBox())!;
  expect(figureBounds.x + figureBounds.width - imageBounds.x - imageBounds.width).toBeLessThan(2);
  expect(toolbarBounds.x).toBeGreaterThanOrEqual(imageBounds.x + imageBounds.width);
  expect(toolbarBounds.y).toBeLessThan(imageBounds.y + imageBounds.height / 2);

  await image.click();
  await page.getByRole('dialog', { name: '图片预览', exact: true }).press('Escape');
  await expect(toolbar).toHaveCSS('opacity', '1');
  await block.getByRole('button', { name: '图片左对齐', exact: true }).click();
  const deleteButton = block.getByRole('button', { name: '删除笔记内容块', exact: true });
  await expect(deleteButton).toHaveCSS('opacity', '1');
  const deleteBounds = (await deleteButton.boundingBox())!;
  toolbarBounds = (await toolbar.boundingBox())!;
  expect(Math.abs(deleteBounds.x + deleteBounds.width / 2 - toolbarBounds.x - toolbarBounds.width / 2)).toBeLessThan(1);
  await page.screenshot({ path: testInfo.outputPath('image-controls-edit.png') });

  await runNotebookAction(notebook, '切换为只读模式');
  await expect(toolbar).toHaveCSS('flex-direction', 'column');
  await notebook.locator('.research-note-header').click({ position: { x: 4, y: 4 } });
  await expect(toolbar).toHaveCSS('opacity', '0');
  await image.click();
  await page.getByRole('dialog', { name: '图片预览', exact: true }).press('Escape');
  await expect(toolbar).toHaveCSS('opacity', '1');
  const zoomBounds = (await toolbar.getByRole('button', { name: '放大图片', exact: true }).boundingBox())!;
  const downloadBounds = (await toolbar.locator('.research-media-download').boundingBox())!;
  expect(Math.abs(zoomBounds.x + zoomBounds.width / 2 - downloadBounds.x - downloadBounds.width / 2)).toBeLessThan(1);
  expect(downloadBounds.y).toBeGreaterThan(zoomBounds.y);
  imageBounds = (await image.boundingBox())!;
  toolbarBounds = (await toolbar.boundingBox())!;
  const readOnlyFigureBounds = (await block.locator('.research-media-block').boundingBox())!;
  expect(readOnlyFigureBounds.x + readOnlyFigureBounds.width - imageBounds.x - imageBounds.width).toBeLessThan(2);
  expect(toolbarBounds.x).toBeGreaterThanOrEqual(imageBounds.x + imageBounds.width);
  await page.screenshot({ path: testInfo.outputPath('image-controls-read.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  imageBounds = (await image.boundingBox())!;
  toolbarBounds = (await toolbar.boundingBox())!;
  expect(toolbarBounds.x).toBeGreaterThanOrEqual(imageBounds.x + imageBounds.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
