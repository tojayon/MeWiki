import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { prepareNativeEdit, runNativeEdit } from './nativeEdits.ts';
import { createAiToolContext, executeAiTool } from './tools.ts';

const noteId = 'fixture-definition';
const insert = { action: 'block-insert', noteId, blockType: 'formula' };
const aligned = '\\begin{aligned}u&=1\\\\v&=2\\end{aligned}';
const fallback = aligned.replace('u', '\\displaystyle u');
const latex = (tex: string) => ({ type: 'latex' as const, tex });
const markdown = (tex: string) => '$$\n' + tex + '\n$$';

describe('editable AI formulas', () => {
  it('advertises an executable example and produces editable rows from straightforward TeX', () => {
    const state = createNotebookFixture(), ctx = createAiToolContext(state, 'test', [noteId]);
    const { formulaExample } = executeAiTool(ctx, 'get_edit_schema', { action: insert.action, blockType: insert.blockType }) as { formulaExample: object };
    expect(executeAiTool(ctx, 'get_capabilities', {})).toMatchObject({ version: 28 });
    const explicit = prepareNativeEdit(state, { ...insert, fields: formulaExample });
    const converted = prepareNativeEdit(state, { ...insert, fields: { tex: aligned } });
    expect(converted.fields).toEqual(explicit.fields);
    expect(converted.fields.parts).toContainEqual({ type: 'lineBreak' });
    expect(converted.fields.parts).toContainEqual({ type: 'alignmentPoint' });
    const starred = prepareNativeEdit(state, { ...insert, fields: { tex: 'K_*=x^*' } });
    expect(starred.fields.parts).toContainEqual({ type: 'operator', operator: 'subscriptStart' });
  });

  it('rejects opaque display environments, including mixed parts and automatic fallbacks', () => {
    const state = createNotebookFixture();
    for (const tex of [aligned, '{' + aligned + '}', '\\begin{gathered}a\\\\b\\end{gathered}', 'a&=1\\\\b&=2']) {
      const parts = [latex('x'), { type: 'operator', operator: 'plus' }, latex(tex)];
      expect(() => prepareNativeEdit(state, { ...insert, fields: { parts } })).toThrow(/parts\[2\].*lineBreak.*alignmentPoint/);
    }
    const update = { action: 'block-update', noteId: 'fixture-application', blockId: 'fixture-application:formula' };
    for (const target of [insert, update]) {
      expect(() => prepareNativeEdit(state, { ...target, fields: { tex: fallback } })).toThrow(/lineBreak.*alignmentPoint/);
      for (const tex of ['x=1+2', '{{x=y}}', 'u+v']) {
        expect(() => prepareNativeEdit(state, { ...target, fields: { parts: [latex(tex)] } })).toThrow(/operator/);
      }
    }
    expect(() => prepareNativeEdit(state, { ...insert, fields: { tex: '1+'.repeat(130) + '1' } })).toThrow(/250/);
  });

  it('keeps genuine local structures intact, including their own alignment marks and comments', () => {
    const state = createNotebookFixture();
    for (const tex of ['\\begin{cases}a,&x<0\\\\b,&x\\ge 0\\end{cases}', '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}',
      '\\tfrac{1-b}{2}', 'K_*', 'x^*', 'x^{n-1}', '\\text{a+b=c}', 'x % \\begin{aligned}\n y']) {
      const parts = [latex('z'), { type: 'operator', operator: 'equals' }, latex(tex)];
      expect(prepareNativeEdit(state, { ...insert, fields: { parts } }).fields.parts).toEqual(parts);
    }
  });

  it('does not revalidate legacy atoms when only metadata changes, or block their replacement', () => {
    const state = createNotebookFixture(), note = state.notes.find(item => item.id === noteId)!;
    const parts = [latex(aligned)];
    note.blocks = [{ id: 'old', type: 'formula', tex: '{' + aligned + '}', parts }, { id: 'source', type: 'formula', tex: 'x' }];
    const update = { action: 'block-update', noteId, blockId: 'old' };
    for (const fields of [{ caption: '更新' }, { caption: '更新', parts }]) {
      const next = runNativeEdit(state, prepareNativeEdit(state, { ...update, fields }));
      expect(next.notes.find(item => item.id === noteId)!.blocks[0]).toMatchObject({ caption: '更新', parts });
    }
    expect(() => prepareNativeEdit(state, { ...update, fields: { parts: [...parts, ...parts] } })).toThrow(/lineBreak/);
    expect(prepareNativeEdit(state, { ...update, fields: { tex: aligned } }).fields.parts).toContainEqual({ type: 'lineBreak' });
    expect(prepareNativeEdit(state, { ...update, blockId: 'source', fields: { tex: 'x=2' } }).fields).toEqual({ tex: 'x=2' });
  });

  it('converts display math in a new note and does not treat code or inline math as independent blocks', () => {
    const state = createNotebookFixture(), ctx = createAiToolContext(state, 'test', []);
    const create = (tex: string) => ({ action: 'note-create', fields: { title: '示例', content: '正文 $a=b$\n\n' + markdown(tex) } });
    expect(() => executeAiTool(ctx, 'propose_edit', create(fallback))).toThrow(/lineBreak/);
    expect(() => executeAiTool(ctx, 'propose_note', { operation: 'create', title: '示例', content: markdown(aligned) })).toThrow(/propose_edit/);
    expect(ctx.proposals).toHaveLength(0);
    const blocks = prepareNativeEdit(state, create(aligned)).noteBlocks!;
    expect(blocks[0]).toMatchObject({ type: 'paragraph', text: '正文 $a=b$' });
    expect(blocks[1]).toMatchObject({ type: 'formula', parts: expect.arrayContaining([{ type: 'lineBreak' }]) });
    expect(executeAiTool(ctx, 'propose_note', { operation: 'create', title: '示例', content: '正文 $a=b$\n\n~~~\n' + markdown(aligned) + '\n~~~' })).toBeTruthy();
  });
});
