import { expect, test } from '@playwright/test';
import path from 'node:path';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { ResearchLibraryStore } from '../server/researchLibraryStore.ts';
import { createExternalAiReview } from '../src/ai/externalReview.ts';
import { openAiWorkspace } from './helpers/ai.ts';

test('previews draft theorem references and asks before applying their source', async ({ page, request }, info) => {
  const settings = process.env.MEWIKI_RESEARCH_SETTINGS;
  test.skip(!settings || !!process.env.MEWIKI_BASE_URL, 'Requires an isolated local store');
  const notebook = createNotebookFixture();
  notebook.view = 'notes';
  const directory = info.outputPath('library');
  const response = await request.post('/api/research-library/catalog', { headers: { 'X-WebBench-Request': 'research-library' },
    data: { name: '草稿引用审阅', directory, mode: 'create', notebook } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { id } = await response.json();
  const store = new ResearchLibraryStore({ settingsFile: path.resolve(settings!) });
  const read = async () => (await store.read(id)).file!;
  const call = createExternalAiReview({ libraryId: id, read,
    archive: (revision, session) => store.archiveExternalAiReview(id, directory, revision, session) });
  const create = async (title: string) => (await call('propose_edit', { action: 'note-create', fields: { title } }) as { noteId: string }).noteId;
  await call('get_capabilities');
  const theorem = await create('范数的基本性质');
  const source = await call('propose_edit', { action: 'block-insert', noteId: theorem, blockType: 'callout',
    alias: 'thm:nonnegative', fields: { title: '非负性定理', text: '任意向量的范数非负。' } }) as { blockId: string };
  const condition = await call('propose_edit', { action: 'block-insert', noteId: theorem, blockType: 'paragraph',
    alias: 'thm:equality', fields: { text: '仅在向量为零时取等。' } }) as { blockId: string };
  const combined = await call('make_note_reference', { refs: ['thm:nonnegative', 'thm:equality'], title: '定理及取等条件' }) as { referenceMarkdown: string };
  const proof = await create('范数应用示例');
  const insert = (blockType: string, fields: Record<string, unknown>) =>
    call('propose_edit', { action: 'block-insert', noteId: proof, blockType, fields });
  await insert('paragraph', { text: '由@{thm:nonnegative}可知。详见' + combined.referenceMarkdown + '。' });
  await insert('formula', { tex: 'x=1', derivationReferences: [{ title: '范数非负性', refs: ['thm:nonnegative'] }] });
  await insert('noteEmbed', { refs: ['thm:nonnegative'] });
  const unrelated = await create('无关建议');
  expect(await call('submit_review')).toMatchObject({ count: 3 });
  const saved = async () => (await read()).notebook.notes.filter(note => [theorem, proof, unrelated].includes(note.id));
  await page.addInitScript(() => {
    localStorage.setItem('mewiki:locale', 'zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode', 'edit');
  });
  await page.goto('/?library=' + id);
  const ai = await openAiWorkspace(page);
  const history = ai.getByRole('dialog', { name: '对话历史' });
  const trigger = ai.getByRole('button', { name: '对话历史', exact: true });
  await trigger.click();
  await history.getByRole('checkbox', { name: /选择《范数的基本性质》的待审修改/ }).check();
  await history.getByRole('button', { name: '移出待审 1 项' }).click();
  const question = page.getByTestId('mewiki-review-dependencies');
  await expect(question).toContainText('范数应用示例');
  await expect(question.getByRole('button', { name: '一起移出待审 2 项' })).toBeVisible();
  await question.getByRole('button', { name: '取消' }).click();
  await expect(question).toHaveCount(0);
  if (!await history.isVisible()) await trigger.click();
  await history.getByRole('button', { name: /范数应用示例.*新建笔记/ }).click();
  await history.getByRole('button', { name: /查看《范数应用示例》第 .* 批修改/ }).click();
  const preview = page.getByTestId('mewiki-ai-review');
  await expect(preview.getByRole('alert')).toHaveCount(0);
  await expect(preview.locator('.research-note-embed')).toContainText('任意向量的范数非负。');
  const theoremLink = preview.getByRole('link', { name: /非负性定理/ }).first();
  await theoremLink.dblclick();
  const details = page.getByTestId('research-note-group-preview');
  await expect(details).toContainText('任意向量的范数非负。');
  await expect(details.getByRole('button', { name: '编辑引用内容' })).toHaveCount(0);
  await details.getByRole('button', { name: '关闭', exact: true }).click();
  await theoremLink.click();
  const inline = page.getByTestId('mewiki-review-reference');
  await expect(inline).toContainText('任意向量的范数非负。');
  await page.screenshot({ path: info.outputPath('theorem-preview.png') });
  await inline.getByRole('button', { name: '关闭', exact: true }).click();
  await preview.getByRole('link', { name: '定理及取等条件', exact: true }).click();
  const grouped = page.getByTestId('research-note-group-preview');
  await expect(grouped).toContainText('任意向量的范数非负。');
  await expect(grouped).toContainText('仅在向量为零时取等。');
  await grouped.getByRole('button', { name: '关闭', exact: true }).click();
  await preview.getByRole('button', { name: '范数非负性', exact: true }).click();
  const basis = page.getByRole('dialog', { name: '范数非负性' });
  await expect(basis).toContainText('任意向量的范数非负。');
  await basis.getByRole('button', { name: '关闭', exact: true }).click();
  const apply = preview.getByRole('button', { name: '应用建议', exact: true }).first();
  await apply.click();
  await expect(question).toContainText('范数的基本性质');
  await expect(question).not.toContainText('无关建议');
  await page.screenshot({ path: info.outputPath('approve-references.png') });
  await question.getByRole('button', { name: '取消' }).click();
  expect(await saved()).toEqual([]);
  await apply.click();
  await question.getByRole('button', { name: '一起应用 2 项' }).click();
  await expect.poll(saved).toHaveLength(2);
  const notes = await saved();
  expect(notes.find(note => note.id === theorem)?.blocks[0].id).toBe(source.blockId);
  expect(notes.find(note => note.id === theorem)?.blocks[1].id).toBe(condition.blockId);
  expect(notes.find(note => note.id === proof)?.blocks).toMatchObject([
    { type: 'paragraph', text: expect.stringContaining(combined.referenceMarkdown) },
    { type: 'formula', derivationReferences: [{ sourceNoteId: theorem, blockIds: [source.blockId] }] },
    { type: 'noteEmbed', sourceNoteId: theorem, blockIds: [source.blockId] },
  ]);
});
