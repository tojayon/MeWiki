import { test, type Page } from '@playwright/test';
import { diskAiConversations } from '../../server/aiConversationDisk.ts';
import { atomicWrite } from '../../server/researchLibraryStore.ts';
import type { AiSession } from '../../src/ai/session.ts';

/** Keep review and undo state local to this browser scenario across reloads. */
export async function seedReviewSession(page: Page, initial: AiSession) {
  const root = test.info().outputPath('ai-disk');
  const run = (operation: string, data: Record<string, unknown> = {}) =>
    diskAiConversations(root, initial.libraryId, operation, data, atomicWrite);
  const active = await run('open');
  if (!('session' in active)) throw new Error('Missing test conversation');
  await run('save', { revision: active.revision, current: { ...initial, conversationId: active.session.conversationId } });
  await page.route(/\/api\/research-library\/ai-conversations\?/, async route => {
    const request = route.request();
    const operation = new URL(request.url()).searchParams.get('operation')!;
    await route.fulfill({ json: await run(operation, request.postDataJSON() ?? {}) });
  });
}
