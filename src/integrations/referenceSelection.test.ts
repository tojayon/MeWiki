import { describe, expect, it } from 'vitest';
import { defaultCalloutAppearance } from '../domain/researchCallout.ts';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { freezeSelection, projectSelection, readSelection, selectionAddress, selectionChanges } from './referenceSelection.ts';

const address = { libraryId: 'library-one', noteId: 'fixture-definition', blockIds: ['definition'] };
function fixture() {
  const state = createNotebookFixture();
  state.notes = state.notes.filter(note => note.id.startsWith('fixture-'));
  const owner = state.notes.find(note => note.id === address.noteId)!;
  owner.tags = ['private-tag'];
  owner.blocks = [{ type:'callout', title: '定义', text:'', id:'definition', appearance: {...defaultCalloutAppearance}, blocks: [
    { id: 'condition', type: 'paragraph', text: '[条件](mewiki-term:term) [原理](#research-note/fixture-summary) [文献](mewiki-cite:?ref=paper)' },
    { id: 'math', type: 'formula', tex: 'x', parts: [{ type: 'symbol', entryId: 'example-vector', bindings: {x3:'(0)'} }],
      showExplanation:true, conditions:'[条件](mewiki-term:term)', layout: 'centered',
      derivationReferences: [{ title:'来源', sourceNoteId:'fixture-application', blockIds:['fixture-application:formula'] }] },
    { id: 'tabs', type:'examples', tabs:[{id:'tab', title:'结论', blocks:[
      {id:'embedded',type:'noteEmbed',sourceNoteId:'fixture-results',blockIds:['fixture-results:text']},
    ]}] },
  ] }, {id:'private',type:'paragraph',text:'不应带出'}];
  state.terms = [{id:'term',name:'条件',meaning:'正数',aliases:[],symbolId:'example-A'}, {id:'another',name:'其他',meaning:'不应带出',aliases:[]}];
  state.literature = [{id:'paper',title:'论文',pdf:{type:'asset',assetId:'a'.repeat(64)},pdfName:'不应带出'}, {id:'extra',title:'不应带出'}];
  state.notes.find(n=>n.id==='fixture-application')!.blocks.push({id:'other',type:'paragraph',text:'不应带出'});
  Object.assign(owner.blocks[0],{privateExtension:'不应带出'});
  return { state, owner };
}

describe('原生选区快照', () => {
  it('keeps an inline group as one link without including the referenced text or attachments', async () => {
    const { state, owner } = fixture();
    const text = '参见[定理一](#research-note/fixture-summary?blocks=rule&blocks=figure&label=1)';
    owner.blocks = [{ type: 'paragraph', id: 'definition', text }];
    state.notes.find(note => note.id === 'fixture-summary')!.blocks = [
      { type: 'paragraph', id: 'rule', text: '未选中的定理原文' },
      { type: 'media', id: 'figure', kind: 'image', source: { type: 'asset', assetId: 'private-image' } },
    ];
    const saved = await freezeSelection(state, address);
    const fixed = await readSelection(saved);
    expect(fixed.notes[0].blocks).toMatchObject([{ text }]);
    expect(fixed.notes.find(note => note.id === 'fixture-summary')?.blocks).toEqual([]);
    expect(JSON.stringify(saved)).not.toMatch(/未选中的定理原文|private-image/);
  });

  it('保留子块、公式绑定、推导、引用和词典，排除兄弟块、普通链接正文、附件和资料库元数据',async()=>{
    const {state,owner}=fixture();
    const ref = await freezeSelection(state,address);
    expect(ref.excerpt).toContain('条件');
    expect(ref.excerpt).not.toContain('mewiki-term:');
    expect(ref.content).not.toContain('不应带出');
    expect(ref.content).not.toContain('private-tag');
    const fixed = await readSelection(JSON.parse(JSON.stringify(ref)));
    expect([owner.blocks[0]]).toMatchObject(fixed.notes[0].blocks);
    expect(fixed.notes[0].blocks[0]).not.toHaveProperty('privateExtension');
    expect(fixed.notes.find(n=>n.id==='fixture-summary')?.blocks).toEqual([]);
    expect(fixed.notes.find(n=>n.id==='fixture-application')?.blocks).toHaveLength(1);
    expect(fixed.notes.find(n=>n.id==='fixture-results')?.blocks).toHaveLength(1);
    expect(fixed.terms?.map(e=>e.id)).toEqual(['term']);
    expect(fixed.symbols.map(e=>e.id)).toEqual(['example-A','example-matrix','example-vector']);
    expect(fixed.literature).toEqual([{id:'paper',title:'论文'}]);
    expect(state.literature![0].pdf).toBeDefined();
  });
  it('只跟随所选正文和依赖变化，与库修订日期和无关内容解耦',async()=>{
    const {state,owner}=fixture();
    const ref=await freezeSelection(state,address);
    owner.updatedAt = '2099-01-01';
    owner.blocks[1]={id:'private',type:'paragraph',text:'其他修改'};
    state.symbols.reverse();
    expect(await freezeSelection(state,address)).toEqual(ref);
    state.symbols.find(s=>s.id==='example-vector')!.meaning='变更后的释义';
    const changed=await freezeSelection(state,address);
    expect(changed.digest).not.toBe(ref.digest);
    const delta = selectionChanges(await readSelection(ref), await readSelection(changed));
    expect(delta.blocks).toBe(false);
    expect(delta.symbols.map(row=>row.id)).toEqual(['example-vector']);
    expect(delta.symbols[0].after?.meaning).toBe('变更后的释义');
    expect(delta.changedTypes.size).toBe(0);
    state.terms![0].meaning='定义已改';
    expect((await freezeSelection(state,address)).digest).not.toBe(changed.digest);
    state.notes=[];
    expect((await readSelection(ref)).terms?.[0].meaning).toBe('正数');
    await expect(freezeSelection(state,address)).rejects.toThrow(/删除|移除/);
  });
  it('按地址和内容一起校验，禁止静默替换来源、超限、循环和缺失依赖',async()=>{
    const {state,owner}=fixture();
    const ref=await freezeSelection(state,address);
    await expect(readSelection({...ref,libraryId:'other'})).rejects.toThrow(/固定/);
    await expect(readSelection({...ref,content:ref.content+' '})).rejects.toThrow(/固定/);
    await expect(readSelection({...ref,title:'other'})).rejects.toThrow(/固定/);
    expect(()=>selectionAddress({...address,blockIds:['a','a']})).toThrow();
    expect(()=>selectionAddress({...address,blockIds:[]})).toThrow();
    expect(selectionAddress({...address,blockIds:[]},true).blockIds).toEqual([]);
    state.terms=[];
    expect(()=>projectSelection(state,address)).toThrow(/依赖/);
    owner.blocks=[{id:'definition',type:'noteEmbed',sourceNoteId:owner.id,blockIds:['definition']}];
    expect(()=>projectSelection(state,address)).toThrow(/循环/);
    owner.blocks=[{id:'definition',type:'paragraph',text:'过大'.repeat(40000)}];
    expect(()=>projectSelection(state,address)).toThrow(/缩小/);
    owner.blocks=[{id:'definition',type:'evidence',runId:'id',runTitle:'test',time:1}];
    expect(()=>projectSelection(state,address)).toThrow(/仅链接/);
  });
  it('单选子块无父块泄漏；不将代码中的链接误当依赖', async () => {
    const {state,owner}=fixture();
    owner.blocks.push({id:'code',type:'paragraph',text:'\x60[不存在](mewiki-term:none)\x60'});
    const fixed=await readSelection(await freezeSelection(state,{...address,blockIds:['code','condition']}));
    expect(fixed.notes[0].blocks.map(b=>b.id)).toEqual(['condition','code']);
    expect(fixed.symbols.map(s=>s.id)).toEqual(['example-A']);
  });
  it('固定数据表值并丢弃原始工作簿，附件与嵌套图片只允许链接', async () => {
    const { state, owner } = fixture();
    owner.blocks = [{type:'dataset',id:'definition',source:{type:'url',url:'https://example.org/data.csv'},sourceName:'workbook.csv',columns:['x'],rows:[['12']]}];
    const saved = await freezeSelection(state,address);
    expect(saved.content).not.toContain('example.org');
    expect(saved.content).not.toContain('workbook.csv');
    expect((await readSelection(saved)).notes[0].blocks[0]).toMatchObject({rows:[['12']]});
    owner.blocks = [{type:'paragraph',id:'definition',text:'![图](https://example.org/picture.png)'}];
    expect(() => projectSelection(state,address)).toThrow(/仅链接/);
  });
});
