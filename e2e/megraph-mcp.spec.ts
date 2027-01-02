import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test } from '@playwright/test';
import path from 'node:path';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { createGraphDiagram } from '../src/domain/researchDiagram.ts';
import { ResearchLibraryStore } from '../server/researchLibraryStore.ts';
import { openAiWorkspace } from './helpers/ai.ts';

test('MeGraph MCP 读取可见图，提议绘图，批准后重开并撤回整批', async ({ page, request }, info) => {
  const settings = process.env.MEWIKI_RESEARCH_SETTINGS;
  test.skip(!settings || !!process.env.MEWIKI_BASE_URL, 'Requires an isolated local store');
  const notebook = createNotebookFixture();
  notebook.view = 'notes';
  const note = notebook.notes.find(n => n.id === 'fixture-definition')!;
  const block = createGraphDiagram('whiteboard');
  block.title = '原图';
  block.code = 'flowchart LR\n A[PRIVATE_MERMAID]';
  block.graph!.nodes = [
    { id:'hidden', label:'PRIVATE_HIDDEN', hidden:true, shape:'rect', tone:'slate', x:0, y:0 },
    { id:'card', label:'参考资料', shape:'card', x:0, y:280, tone:'blue',
      extension:{type:'custom', payload:{ raw:'PRIVATE_PAYLOAD' }} },
  ];
  note.blocks = [block];
  const response = await request.post('/api/research-library/catalog', { headers:{'X-WebBench-Request':'research-library'},
    data:{name:'白板审阅', directory:info.outputPath('library'), mode:'create', notebook} });
  expect(response.ok(),await response.text()).toBeTruthy();
  const {id} = await response.json();
  const store = new ResearchLibraryStore({settingsFile:path.resolve(settings!)});
  const saved = async () => {
    const snapshot = await store.read(id);
    if (!snapshot.file) throw new Error(snapshot.error || '测试资料库未返回已保存的笔记。');
    return snapshot.file.notebook.notes.find(n => n.id === note.id)!.blocks;
  };
  // A separate SQLite connection can see a busy database mid-commit. Wait for
  // the review HTTP response to finish before checking the persisted blocks.
  const commit = async (button: import('@playwright/test').Locator) => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST'
        && new URL(r.url()).pathname === '/api/research-library/ai-conversations'
        && new URL(r.url()).searchParams.get('operation') === 'save-reviews', {timeout:180000}),
      button.click(),
    ]);
    expect(response.ok()).toBe(true);
    expect(await response.finished()).toBeNull();
    await expect(button).toBeHidden({timeout:30000});
  };
  const before = await saved();
  const client = new Client({ name:'whiteboard-fixture',version:'1' });
  const target = {noteId:note.id,blockId:block.id};
  try {
    const runtime = process.env.MEWIKI_TEST_MCP_RUNTIME;
    const cli = runtime ? path.join(runtime, 'mewiki-mcp.mjs') : path.resolve('scripts/mewiki-mcp.mjs');
    await client.connect(new StdioClientTransport({command:runtime ? path.join(runtime, 'node', 'node.exe') : process.execPath,
      args:['--experimental-strip-types',cli,'--library',id,'--settings',path.resolve(settings!)]}));
    const call = async (name:string,args:Record<string,unknown> = {}) => {
      const result = await client.callTool({name,arguments:args});
      expect(result.isError,JSON.stringify(result.content)).toBeFalsy();
      const text = (result.content as {text:string}[])[0].text;
      expect(text).not.toMatch(/PRIVATE_|"payload"/);
      return JSON.parse(text);
    };
    expect((await call('get_capabilities')).review.actions).toContain('block-update');
    const schema = await call('get_edit_schema',{action:'block-update',blockType:'diagram'});
    expect(schema.parameters.properties.fields.properties.graphPatch.additionalProperties).toBe(false);
    await call('read_note',{noteId:note.id});
    const current = await call('read_block',target);
    expect(current.fields.graphView.nodes).toMatchObject([{id:'card',edit:'geometry'}]);
    const invalid = await client.callTool({name:'propose_edit',arguments:{...target,action:'block-update',
      fields:{ graphPatch:{ updateNodes:[{id:'hidden',label:'禁止'}] } }}});
    expect(invalid.isError).toBe(true);
    const labels = ['采样 s','调度 tₖ','采纳 aₙ','评价 t','下次采纳'];
    const addNodes = labels.map((label,i)=>({id:'n'+i,label,x:i*280,y:0}));
    const addEdges = ['调度时包龄','剩余等待时间','已保持时长',''].map((label,i)=>({
      id:'e'+i,label,source:'n'+i,target:'n'+(i+1),
    }));
    await call('propose_edit',{...target,action:'block-update',fields:{graphPatch:{
      addNodes,updateNodes:[{id:'card',x:260}],
      addEdges:[...addEdges,{id:'age',source:'n0',target:'n2',from:'top',to:'top',dashed:true,route:'step',label:'采纳包龄',motion:{kind:'dash'}}],
    }}});
    await call('propose_edit',{noteId:note.id,blockType:'diagram',action:'block-insert',
      fields:{mode:'megraph',title:'新建图',graphPatch:{addNodes:[{id:'md',x:0,y:0,label:'**采样记录**',shape:'markdown'}]}}});
    expect(await call('submit_review')).toMatchObject({count:2});
    expect(await saved()).toEqual(before);
  } finally { await client.close(); }

  await page.addInitScript(() => {
    localStorage.setItem('mewiki:locale','zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode','edit');
  });
  await page.goto('/?library='+id);
  const ai = await openAiWorkspace(page);
  const trigger = ai.getByRole('button',{ name:'对话历史',exact:true });
  const history = ai.getByRole('dialog',{ name:'对话历史' });
  await trigger.click();
  await history.getByRole('checkbox',{name:'全选待审修改'}).check();
  await commit(history.getByRole('button',{name:'同意 2 项'}));
  await history.getByRole('checkbox',{name:'全选待审修改'}).waitFor({state:'detached',timeout:120000});
  expect(await saved()).toHaveLength(2);
  const approved = await saved();
  const original = approved.find(b=>b.id === block.id);
  if(original?.type!=='diagram') throw Error('未保存原白板');
  expect(original.code).toEqual(block.code);
  expect(original.graph!.nodes.slice(0,2)).toEqual([block.graph!.nodes[0],{...block.graph!.nodes[1],x:260}]);
  expect(original.graph!.edges).toHaveLength(5);
  expect(original.graph!.edges.at(-1)).toMatchObject({label:'采纳包龄',dashed:true,motion:{kind:'dash'}});
  expect(approved.find(b=>b.id !== block.id)).toMatchObject({mode:'megraph',graph:{nodes:[{shape:'markdown'}]}});
  await page.reload();
  await openAiWorkspace(page);
  await trigger.click();
  await history.getByText('外部修改记录（1）').click();
  await history.getByRole('button',{name:/^查看版本记录/}).click();
  const versions = page.getByTestId('mewiki-review-versions');
  await expect(versions.locator('.mewiki-version-board img').first()).toBeVisible();
  await expect.poll(() => versions.locator('.mewiki-version-board img').first().evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(versions).toContainText('采纳包龄');
  await expect(versions).not.toContainText('PRIVATE_');
  await expect(versions).toContainText('动态虚线');
  await versions.screenshot({path:info.outputPath('whiteboard-versions.png')});
  await versions.getByRole('button',{name:'查看白板预览'}).first().click();
  const viewer = page.locator('.research-diagram-viewer');
  await expect(viewer).toBeVisible();
  const scale = viewer.locator('[data-ui="diagram-scale"]');
  const initialScale = await scale.innerText();
  await viewer.getByRole('button',{name:'放大绘图'}).click();
  await expect(scale).not.toHaveText(initialScale);
  await viewer.getByRole('button',{name:'关闭MeGraph 白板'}).click();
  await expect(viewer).toBeHidden();
  await commit(versions.getByRole('button',{name:'撤回本批同时应用的 2 项'}));
  expect(await saved()).toEqual(before);
  await commit(versions.getByRole('button',{name:'再次应用'}));
  expect(await saved()).toEqual([original]);
});
