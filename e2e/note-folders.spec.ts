import { expect, test, type Page } from '@playwright/test';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { createResearchNote } from '../src/domain/researchNotebook.ts';

async function setup(page: Page) {
  const state = createNotebookFixture();
  state.notes = ['受控对象模型','控制器模型','状态失配模型','输入失配模型','数值验证','线性系统基础'].map((name, i) =>
    ({ ...createResearchNote(name), id: 'entry'+i, library: i===5?'foundation':'research',
      tags: i===0 ? ['研究/系统建模','待核对'] : i===1 ? ['研究/系统建模'] : i<4 ? ['研究/失配分析'] : [] }));
  state.open = true;
  state.view = 'notes';
  state.activeNoteId = 'entry0';
  await page.addInitScript(initial => {
    const key='mewiki:research-notebook';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(initial));
    localStorage.setItem('mewiki:locale','zh-CN');
    localStorage.setItem('mewiki:research-notebook-sidebar-collapsed','false');
    localStorage.setItem('mewiki:research-notebook-mode','edit');
  }, state);
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({json:{libraries:[{ id:'default', name:'示例', directory:null }],contextDefaults:{}}}));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({json:{directory:null,file:null}}));
  await page.goto('/');
  const side=page.locator('#research-notebook-sidebar');
  await side.getByRole('button',{name:'目录视图'}).click();
  return side;
}

test('标签预览、文件树缩进、筛选、折叠与跨分区记忆', async ({page},info)=>{
  const side=await setup(page);
  const btn=(name:string)=>side.getByRole('button',{name,exact:true});
  await btn('从标签生成目录').click();
  const preview=page.getByRole('dialog',{name:'从标签生成目录'});
  await expect(preview.getByLabel('受控对象模型')).toHaveValue('');
  await preview.getByLabel('标签范围').selectOption('研究');
  await preview.getByRole('button',{name:'归档 4 篇笔记'}).click();
  const parent=btn('收起目录 研究');
  const child=btn('收起目录 研究/系统建模');
  const parentIcon=(await parent.locator('svg').last().boundingBox())!;
  const childIcon=(await child.locator('svg').last().boundingBox())!;
  const fileIcon=(await btn('受控对象模型').locator('svg').first().boundingBox())!;
  expect(childIcon.x-parentIcon.x).toBeGreaterThan(10);
  expect(fileIcon.x-childIcon.x).toBeCloseTo(childIcon.x-parentIcon.x,0);
  expect(parentIcon.y).toBeLessThan(childIcon.y);
  expect(childIcon.y).toBeLessThan(fileIcon.y);
  await expect(btn('受控对象模型')).toHaveCount(1);
  await side.screenshot({path: info.outputPath('folders.png')});
  await parent.click();
  await expect(btn('控制器模型')).toBeHidden();
  await side.getByLabel('搜索研究笔记').fill('控制器模型');
  await expect(btn('控制器模型')).toBeVisible();
  await expect(btn('输入失配模型')).toBeHidden();
  await side.getByLabel('搜索研究笔记').fill('');
  await expect(btn('控制器模型')).toBeHidden();
  await btn('定位当前笔记').click();
  await expect(btn('受控对象模型')).toBeVisible();
  await btn('标签视图').click();
  await expect(btn('受控对象模型')).toHaveCount(2);
  await btn('目录视图').click();
  await page.getByRole('tab',{name:'基础理论',exact:true}).click();
  await expect(btn('标签视图')).toHaveAttribute('aria-pressed','true');
  await btn('目录视图').click();
  await expect(btn('线性系统基础')).toBeVisible();
  await expect(parent).toHaveCount(0);
  await page.getByRole('tab',{name:'研究记录',exact:true}).click();
  await expect(parent).toBeVisible();
  await page.reload();
  await expect(parent).toBeVisible();
  await expect(btn('受控对象模型')).toHaveCount(1);
});

test('创建和整理文件夹，拖拽、排序、批量移动及删除时保留笔记',async({page})=>{
  const side=await setup(page);
  const btn=(name:string)=>side.getByRole('button',{name,exact:true});
  const input=side.getByLabel('目录名称',{exact:true});
  const save=async (name:string)=>{await input.fill(name);await input.press('Enter')};
  await btn('新建目录').click();
  await save('研究');
  await btn('收起目录 研究').click({button:'right'});
  await btn('新建子目录').click();
  await save('分析');
  await btn('收起目录 研究/分析').press('F2');
  await save('系统分析');
  await btn('受控对象模型').dragTo(btn('收起目录 研究/系统分析'));
  const files = side.locator('[data-folder-path="研究/系统分析"]');
  await expect(files.getByRole('button',{name:'受控对象模型',exact:true})).toBeVisible();
  await btn('多选笔记').click();
  await btn('输入失配模型').click();
  await btn('状态失配模型').click();
  await btn('移动所选笔记（2）').click();
  await side.getByLabel('目标目录').selectOption({label:'研究/系统分析'});
  await btn('确认移动').click();
  await btn('输入失配模型').click({button:'right'});
  await btn('上移').click();
  await expect(files.locator('[data-note-id]').first()).toHaveAttribute('data-note-id','entry3');
  await btn('收起目录 研究/系统分析').click({button:'right'});
  await btn('删除目录').click();
  await btn('确认删除目录').click();
  await expect(side.locator('[data-folder-path="研究"] [data-note-id]')).toHaveCount(3);
  await expect(side.locator('[data-note-id]')).toHaveCount(5);
  await btn('收起目录 研究').click({button:'right'});
  await side.getByRole('dialog',{name:'研究',exact:true}).getByRole('button',{name:'新建笔记'}).click();
  await expect(side.locator('[data-folder-path="研究"] [data-note-id]')).toHaveCount(4);
});

test('文件夹拖动、同级重排、窄屏与空目录重载', async ({page}, info) => {
  const side = await setup(page);
  const btn = (name: string) => side.getByRole('button', {name, exact:true});
  for (const name of ['一组','二组','三组']) {
    await btn('新建目录').click();
    const input = side.getByLabel('目录名称', {exact:true});
    await input.fill(name);
    await input.press('Enter');
  }
  await btn('收起目录 二组').dragTo(btn('收起目录 一组'));
  await expect(btn('收起目录 一组/二组')).toBeVisible();
  await btn('收起目录 三组').dragTo(btn('收起目录 一组'), {targetPosition:{x:52,y:3}});
  await expect(side.locator('[data-folder-id]').first()).toHaveText('三组');
  await btn('收起目录 一组').press('ArrowLeft');
  await expect(btn('展开目录 一组')).toBeVisible();
  await page.reload();
  await expect(btn('展开目录 一组')).toBeVisible();
  await page.setViewportSize({width:390,height:680});
  await page.getByRole('button',{ name:'展开笔记左侧面板',exact:true }).click();
  await btn('展开目录 一组').click();
  await expect(btn('收起目录 一组/二组')).toBeVisible();
  expect(await side.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await btn('多选笔记').click();
  await btn('控制器模型').click();
  await expect(btn('移动所选笔记（1）')).toBeVisible();
  await side.screenshot({path:info.outputPath('folders-mobile.png')});
  await btn('多选笔记').click();
  await btn('控制器模型').click();
  await expect(side).toBeHidden();
});
