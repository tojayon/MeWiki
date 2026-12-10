import { expect, test } from '@playwright/test';
import { openSettingsSection } from './helpers/settings.ts';

test('saves private S3 credentials locally and exposes only a redacted status', async ({ page }) => {
  const configuration = { endpoint: 'https://objects.example.invalid', region: 'us-east-1', bucket: 'private-library', prefix: 'mewiki/attachments', forcePathStyle: false, accessKeyId: 'test-access-key', secretAccessKey: 'test-secret-key' };
  let saved: typeof configuration | undefined;
  const requests: string[] = [];
  page.on('request', request => { if (request.url().includes('/object-storage')) requests.push(`${request.method()} ${request.url()}`); });
  await page.route('**/api/research-library/object-storage/test', async route => {
    expect(await route.request().postDataJSON()).toMatchObject(configuration);
    await route.fulfill({ json: { connected: true } });
  });
  await page.route('**/api/research-library/object-storage', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: Boolean(saved), endpoint: saved?.endpoint ?? '', region: saved?.region ?? 'us-east-1', bucket: saved?.bucket ?? '', prefix: saved?.prefix ?? 'mewiki/attachments', forcePathStyle: false, hasCredentials: Boolean(saved) } });
    saved = route.request().method() === 'PUT' ? await route.request().postDataJSON() : undefined;
    await route.fulfill({ json: { enabled: Boolean(saved), endpoint: saved?.endpoint ?? '', region: saved?.region ?? 'us-east-1', bucket: saved?.bucket ?? '', prefix: saved?.prefix ?? 'mewiki/attachments', forcePathStyle: false, hasCredentials: Boolean(saved) } });
  });
  await page.goto('/');
  await openSettingsSection(page, 'storage');
  const storage = page.getByTestId('research-library-storage');
  await storage.getByRole('textbox', { name: 'S3 Endpoint', exact: true }).fill(configuration.endpoint);
  await storage.getByRole('textbox', { name: '区域', exact: true }).fill(configuration.region);
  await storage.getByRole('textbox', { name: '存储桶名称', exact: true }).fill(configuration.bucket);
  await storage.getByRole('textbox', { name: 'Access Key ID', exact: true }).fill(configuration.accessKeyId);
  await storage.getByRole('textbox', { name: 'Secret Access Key', exact: true }).fill(configuration.secretAccessKey);
  await storage.getByRole('button', { name: '测试连接', exact: true }).click();
  await expect.poll(() => requests.some(request => request.includes('object-storage/test'))).toBe(true);
  await storage.getByRole('button', { name: '保存对象存储', exact: true }).click();
  await expect.poll(() => requests.some(request => request.startsWith('PUT'))).toBe(true);
  await expect(storage.getByText('已启用', { exact: true })).toBeVisible();
  await expect(storage.getByRole('textbox', { name: 'Secret Access Key', exact: true })).toHaveValue('');
  await expect(storage.getByRole('textbox', { name: 'Secret Access Key', exact: true })).toHaveAttribute('placeholder', '已保存，留空保持不变');
  expect(JSON.stringify(await page.locator('.research-library-dialog').innerText())).not.toContain(configuration.secretAccessKey);
});
