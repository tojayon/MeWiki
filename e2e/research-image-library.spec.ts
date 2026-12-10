import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createResearchNote } from '../src/domain/researchNotebook.ts';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { closeSettingsPage, openSettingsSection } from './helpers/settings.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAYAAACbU/80AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAN0lEQVRIie2WsQ0AAAjC+JqfeLKe4dKB3QSEpoNPxQOqBTOE+IZYRLWK5xjhHCOQVCSbUMpLDg7V2l2IkGDTEwAAAABJRU5ErkJggg==', 'base64');
const settings = path.resolve(process.env.MEWIKI_RESEARCH_SETTINGS || '.mewiki/media-e2e-settings.json');

function transparentIllustratorPdf() {
  const stream = '1 0 0 rg\n20 20 60 60 re\nf\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ProcSet [/PDF] >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let source = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(source));
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(source);
  source += `xref\n0 5\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(source);
}

test('imports a local picture independently, migrates it to disk, and reuses it in two notes', async ({ page }, info) => {
  await rm(settings, { force: true });
  const root = await mkdtemp(path.join(tmpdir(), 'mewiki-image-library-'));
  try {
    const notes = ['观测笔记', '分析笔记'].map(title => ({ ...createResearchNote(title), library: 'research' as const }));
    const notebook = { ...createNotebookFixture(), open: true, view: 'notes' as const, activeNoteId: notes[0].id, notes };
    await page.addInitScript(state => {
      if (localStorage.getItem('image-library-fixture')) return;
      localStorage.setItem('image-library-fixture', '1');
      localStorage.setItem('mewiki:research-notebook', JSON.stringify(state));
      localStorage.setItem('mewiki:research-notebook-mode', 'edit');
    }, notebook);
    await page.goto('/');
    const imagesTab = page.getByRole('tab', { name: '图片库', exact: true });
    const sidebar = page.getByRole('complementary', { name: '图片库', exact: true });
    const previewButton = sidebar.getByRole('button', { name: '预览图片 moon.png' });
    await imagesTab.click();
    await expect(sidebar.getByText('图片库为空。')).toBeVisible();
    await sidebar.getByLabel('导入图片文件').setInputFiles([
      { name: 'moon.png', mimeType: 'image/png', buffer: png },
      { name: 'duplicate.png', mimeType: 'image/png', buffer: png },
      { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('invalid content') },
    ]);
    await expect(sidebar.getByRole('alert')).toContainText('broken.png');
    await expect(previewButton).toBeVisible();
    const thumbnail = previewButton.locator('.research-image-library-thumbnail');
    await expect(thumbnail).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.evaluate(() => { document.documentElement.dataset.mewikiTheme = 'dark'; });
    await expect(thumbnail).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.evaluate(() => { document.documentElement.removeAttribute('data-mewiki-theme'); });
    await expect(sidebar.getByRole('button', { name: /预览图片/ })).toHaveCount(1);
    await expect(page.locator('.research-media-block')).toHaveCount(0);
    await sidebar.getByRole('searchbox').fill('none');
    await expect(sidebar.getByText('没有匹配的图片')).toBeVisible();
    await page.reload();
    await imagesTab.click();
    await expect(previewButton).toBeVisible();

    await openSettingsSection(page, 'storage');
    const storage = page.getByTestId('research-library-storage');
    await storage.getByRole('textbox', { name: '本地保存路径', exact: true }).fill(path.join(root, '资料库'));
    await storage.getByRole('button', { name: '检查路径', exact: true }).click();
    await storage.getByRole('button', { name: '迁移到此目录', exact: true }).click();
    await expect(storage.getByText('本地自动保存已启用', { exact: true })).toBeVisible();
    await closeSettingsPage(page);
    await page.reload();
    await imagesTab.click();
    await previewButton.click();
    const preview = page.getByTestId('research-image-library-preview');
    const image = preview.getByRole('img', { name: 'moon.png', exact: true });
    await expect(image).toBeVisible();
    const previewSurface = preview.locator('.device-record-modal-content');
    await expect(previewSurface).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.evaluate(() => { document.documentElement.dataset.mewikiTheme = 'dark'; });
    await expect(previewSurface).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.evaluate(() => { document.documentElement.removeAttribute('data-mewiki-theme'); });
    await expect(image).toHaveAttribute('src', /\/api\/research-library\/media\/assets\//);
    await preview.getByRole('button', { name: '插入到当前笔记' }).click();
    const firstImage = page.locator('.research-media-block img');
    await expect(firstImage).toBeVisible();
    const original = await firstImage.getAttribute('src');

    await page.getByRole('tab', { name: '研究记录', exact: true }).click();
    await page.getByText('分析笔记', { exact: true }).click();
    await expect(page.getByLabel('笔记标题', { exact: true })).toHaveValue('分析笔记');
    await imagesTab.click();
    await previewButton.click();
    await preview.getByRole('button', { name: '插入到当前笔记' }).click();
    await expect(page.locator('.research-media-block img')).toHaveAttribute('src', original!);

    await page.setViewportSize({ width: 390, height: 844 });
    const collapse = page.getByRole('button', { name: '收起笔记左侧面板', exact: true });
    if (await collapse.isVisible()) await collapse.click();
    await imagesTab.click();
    await expect(previewButton).toBeVisible();
    await previewButton.click();
    await expect(image).toBeVisible();
    const bounds = (await preview.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    await page.screenshot({ path: info.outputPath('image-library-mobile.png') });
  } finally {
    await rm(settings, { force: true });
    await rm(root, { recursive: true, force: true });
  }
});

test('imports Illustrator into the image library and inserts its preview with the original attachment', async ({ page }) => {
  await rm(settings, { force: true });
  try {
    const illustratorPdf = transparentIllustratorPdf();
    const originalAssetId = createHash('sha256').update(illustratorPdf).digest('hex');
    const note = { ...createResearchNote('插入 AI 图'), library: 'research' as const };
    const notebook = { ...createNotebookFixture(), open: true, view: 'notes' as const, activeNoteId: note.id, notes: [note],
      imageLibrary: [{ assetId: 'f'.repeat(64), originalAssetId, name: 'transparent.ai' }] };
    await page.addInitScript(state => {
      localStorage.setItem('mewiki:research-notebook', JSON.stringify(state));
      localStorage.setItem('mewiki:research-notebook-mode', 'edit');
    }, notebook);
    await page.goto('/');
    const imagesTab = page.getByRole('tab', { name: '图片库', exact: true });
    const sidebar = page.getByRole('complementary', { name: '图片库', exact: true });
    await imagesTab.click();
    await sidebar.getByLabel('导入图片文件').setInputFiles({ name: 'transparent.ai', mimeType: 'application/postscript', buffer: illustratorPdf });
    const previewButton = sidebar.getByRole('button', { name: '预览图片 transparent.ai', exact: true });
    await expect(previewButton).toBeVisible();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mewiki:research-notebook')!).imageLibrary[0].assetId)).not.toBe('f'.repeat(64));
    await previewButton.click();
    const preview = page.getByTestId('research-image-library-preview');
    const previewImage = preview.getByRole('img', { name: 'transparent.ai', exact: true });
    await expect(previewImage).toBeVisible();
    const alphaSummary = await previewImage.evaluate(image => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const cornerPixel = [...pixels.slice(0, 4)];
      let transparentPixels = 0;
      for (let index = 3; index < pixels.length; index += 4) {
        if (pixels[index] < 255) transparentPixels++;
      }
      return { width: canvas.width, height: canvas.height, cornerPixel, transparentPixels };
    });
    expect(alphaSummary.transparentPixels, `${alphaSummary.width}x${alphaSummary.height} preview pixels should have a white opaque background`).toBe(0);
    expect(alphaSummary.cornerPixel).toEqual([255, 255, 255, 255]);
    await expect(preview.getByRole('link', { name: '下载原件', exact: true })).toHaveAttribute('download', 'transparent.ai');
    await preview.getByRole('button', { name: '插入到当前笔记', exact: true }).click();
    const image = page.locator('.research-media-block img');
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute('alt', 'transparent.ai');
    const references = await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem('mewiki:research-notebook')!);
      return { library: state.imageLibrary, block: state.notes[0].blocks.find(block => block.type === 'media') };
    });
    expect(references.library).toMatchObject([{ name: 'transparent.ai', originalAssetId: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    expect(references.block).toMatchObject({ source: { type: 'asset', assetId: references.library[0].assetId }, illustratorOriginal: { type: 'asset', assetId: references.library[0].originalAssetId } });
  } finally {
    await rm(settings, { force: true });
  }
});
