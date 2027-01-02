import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applyNativeProposal, createNativeProposal, type AiNativeProposal } from '../ai/nativeProposals.ts';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import AiProposalReview from './AiProposalReview.tsx';

function render(state: ResearchNotebookState, ...proposals: AiNativeProposal[]) {
  return renderToStaticMarkup(createElement(AiProposalReview, {
    state, proposals, proposal: proposals.at(-1)!, libraryId: 'test', changes: [], disabledReason: '', mutating: false,
    onApply() {}, onApplyItem() {}, onReject() {}, onRevise: async () => true,
    onClose() {}, onSelect() {}, onOpenNote() {}, onVersions() {},
  }));
}

function fixture() {
  const state = createNotebookFixture();
  state.folders = [
    { id: 'root', library: 'research', parentId: null, name: '观测记录', order: 0 },
    { id: 'other', library: 'research', parentId: null, name: '分析结果', order: 10 },
    { id: 'nested', library: 'research', parentId: 'root', name: '温度', order: 0 },
  ];
  return state;
}

describe('目录建议审阅', () => {
  it('先预演同批父目录，再展示子目录的完整路径和审批入口', () => {
    const state = fixture();
    const parent = createNativeProposal(state, 'test', { action: 'folder-create', fields: { name: '样本' } });
    const next = applyNativeProposal(state, parent, 'test').state;
    const child = createNativeProposal(next, 'test', { action: 'folder-create', fields: { name: '原始数据', parentId: parent.targetId } });
    const html = render(state, parent, child);
    expect(html).toContain('研究记录 / 样本 / 原始数据');
    expect(html).toContain('同意此修改');
    expect(html).not.toContain('调整此修改');
    expect(html).not.toContain('内容冲突');
    expect(state.folders).toHaveLength(3);
  });

  it('同级排序按实际位置展示，不用内部排序值', () => {
    const state = fixture();
    const move = createNativeProposal(state, 'test', { action: 'folder-move', folderId: 'other', fields: { parentId: '', beforeFolderId: 'root' } });
    const html = render(state, move);
    expect(html).toContain('同级位置 2 / 2');
    expect(html).toContain('同级位置 1 / 2');
  });

  it('删除顶层目录展示上提子目录和转入未归档的直属笔记', () => {
    const state = fixture();
    Object.assign(state.notes.at(-1)!, { library: 'research', folderId: 'root', title: '样本记录' });
    const proposal = createNativeProposal(state, 'test', { action: 'folder-delete', folderId: 'root' });
    const html = render(state, proposal);
    expect(html).toContain('1 个子目录移至「顶层」');
    expect(html).toContain('1 篇笔记移至「未归档」');
    expect(html).toContain('温度');
    expect(html).toContain('样本记录');
    expect(html).not.toContain('通用内容。');
  });

  it('目录变化时保留原名和建议，阻止应用', () => {
    const state = fixture();
    const proposal = createNativeProposal(state, 'test', { action: 'folder-rename', folderId: 'root', fields: { name: '测量' } });
    state.folders![0].name = '实测';
    const html = render(state, proposal);
    expect(html).toContain('内容冲突');
    expect(html).toContain('观测记录');
    expect(html).toContain('实测');
    expect(html).toContain('测量');
    expect(html).not.toContain('同意此修改');
  });
});
