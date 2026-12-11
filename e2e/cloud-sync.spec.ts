import { expect, test } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { openSettingsSection } from './helpers/settings.ts';

const settingsFile = path.resolve(process.env.MEWIKI_RESEARCH_SETTINGS || '.mewiki/cloud-sync-e2e-settings.json');
let root: string;
test.beforeEach(async ({ page }) => {
  await rm(settingsFile, { force: true });
  root = await mkdtemp(path.join(tmpdir(), 'mewiki-cloud-sync-e2e-'));
  const state = createNotebookFixture();
  await page.addInitScript(value => {
    if (!localStorage.getItem('cloud-sync-seeded')) {
      localStorage.setItem('mewiki:research-notebook', JSON.stringify(value));
      localStorage.setItem('cloud-sync-seeded', '1');
    }
  }, state);
});
test.afterEach(async () => {
  await rm(settingsFile, { force: true });
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('mewiki-cloud-sync-e2e-')) await rm(root, { recursive: true, force: true });
});

test('authorizes one cloud library, previews the first sync, and confirms it explicitly', async ({ page, context }) => {
  const calls: string[] = [];
  const challenge = 'A'.repeat(43);
  let status: Record<string, unknown> = { phase: 'off' };
  await page.route('**/api/research-library/cloud-sync?*', async route => {
    const body = route.request().postDataJSON(), action = body.action as string;
    calls.push(action);
    if (action === 'authorize') status = { phase: 'authorizing', canFinish: true, authorizationUrl: 'https://wiki.mecore.cc/library-sync/authorize?challenge=' + challenge };
    if (action === 'exchange') status = { phase: 'preview', target: '云端同名库' };
    if (action === 'preview') status = { phase: 'preview', target: '云端同名库', revision: 'fixture-revision', push: 2, pull: 1, conflicts: [] };
    if (action === 'sync') {
      expect(body.revision).toBe('fixture-revision');
      status = { phase: 'bound', target: '云端同名库', changed: true };
    }
    await route.fulfill({ json: action === 'disconnect' ? { phase: 'off' } : action === 'status' ? status : status });
  });
  await context.route('https://wiki.mecore.cc/library-sync/authorize?*', route => route.fulfill({ contentType: 'text/html', body: '<title>Authorize cloud sync</title>' }));
  await page.goto('/?page=research-notebook');
  const workspace = page.getByTestId('research-notebook');
  await openSettingsSection(page, 'storage');
  const pathField = page.getByRole('textbox', { name: '本地保存路径', exact: true });
  await pathField.fill(path.join(root, 'library'));
  await page.getByRole('button', { name: '检查路径', exact: true }).click();
  await page.getByRole('button', { name: '迁移到此目录', exact: true }).click();
  const panel = page.locator('#setting-cloud-sync');
  await expect(panel.getByRole('status')).toHaveText('未绑定云端库');
  await panel.getByRole('button', { name: '连接官方云端库' }).click();
  await expect(panel.getByRole('status')).toHaveText('等待授权');
  const popup = context.waitForEvent('page');
  await panel.getByRole('link', { name: '在浏览器授权同步' }).click();
  await expect(await popup).toHaveURL(/library-sync\/authorize/);
  await panel.getByRole('button', { name: '完成授权' }).click();
  await panel.getByRole('button', { name: '预览首次同步' }).click();
  await expect(panel.getByText('待上传 2 项', { exact: true })).toBeVisible();
  await expect(panel.getByText('待下载 1 项', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 420, height: 780 });
  expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await panel.getByRole('button', { name: '确认同步' }).click();
  await expect(panel.getByRole('button', { name: '立即同步' })).toBeVisible();
  await expect(panel.getByRole('status')).toHaveText('已绑定云端库');
  expect(calls.filter(action => action !== 'status')).toEqual(['authorize', 'exchange', 'preview', 'sync']);
  await expect(workspace).toBeVisible();
});
