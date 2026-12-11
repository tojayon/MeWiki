import { expect, test } from '@playwright/test';
import { openSettingsSection } from './helpers/settings.ts';

test('opens the official cloud in a separate tab and keeps the local library open', async ({ page, context }) => {
  const official = 'https://wiki.mecore.cc/';
  await context.route(official, route => route.fulfill({ contentType: 'text/html', body: '<title>Official MeWiki</title>' }));
  await page.goto('/');
  const settings = await openSettingsSection(page, 'libraries');
  const localUrl = page.url();
  const link = settings.getByRole('link', { name: '打开官方云端资料库' });
  await expect(link).toHaveAttribute('rel', /\bnoopener\b/);
  const popup = context.waitForEvent('page');
  await link.click();
  await expect(await popup).toHaveURL(official);
  await expect(page).toHaveURL(localUrl);
  await expect(settings).toBeVisible();
});
