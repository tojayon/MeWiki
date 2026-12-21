import { describe, it, expect } from 'vitest';
import manifest from '../../../plugins/webbench-views/manifest.json';
import { parsePluginManifest } from './manifest.ts';
import { parsePluginContent, buildPluginSourceUrl } from './runtime.ts';
import { compareLocalRows, localData } from './localReference.ts';
const plugin = parsePluginManifest(manifest);
const source = {
  provider: plugin.id, schemaVersion: 1, contentType: 'parameter-set', title: '参数配置',
  data: { origin: 'http://127.0.0.1:4183', scope: '工况 C002', locator: '{"scope":"A&B?x#y"}',
    preview: { table: { columns: ['参数', '生效值'], total: 1, offset: 0, rows: [['状态','1']] } } }
};
describe('数据型本机引用', () => {
  it('按稳定路径比较同名参数，区分变值、来源变化、新增与缺失', () => {
    const columns = ['参数', '值', '层级', '路径'];
    const saved = { columns, total: 4, offset: 0, rows: [
      ['种子', '10', '方案', 'x.seed'], ['种子', '20', '工况', 'y.seed'],
      ['种子', '0', '重复', 'z.seed'], ['时间', '4', '实验', 'time'],
    ]};
    const next = {key:3,label:0,value:1, rows:[
      ['时间', '4', '工况', 'time'], ['种子', '21', '工况', 'y.seed'],
      ['种子', '10', '方案', 'x.seed'], ['增益', '5', '实验', 'gain'],
    ]};
    expect(compareLocalRows(saved, next)).toMatchObject([
      {path:'y.seed',previous:'20',current:'21'}, {path:'z.seed',previous:'0',current:undefined},
      {path:'time',beforeDetails:'实验',afterDetails:'工况'}, {path:'gain',previous:undefined,current:'5'},
    ]);
    expect(compareLocalRows(saved, {...next,rows:[...saved.rows].reverse()})).toEqual([]);
    expect(compareLocalRows(saved, {...next,rows:[]})).toHaveLength(4);
    for (const patch of [{key:1},{label:4},{value:-1},{rows:[['a']]},{rows:[next.rows[0], next.rows[0]]}])
      expect(()=>compareLocalRows(saved, {...next,...patch})).toThrow();
    expect(()=>compareLocalRows({...saved,total:5},next)).toThrow();
  });
  it('表格可离线复原，来源只带定位数据', () => {
    const content = parsePluginContent(plugin, source);
    expect(localData(content).preview.table?.rows[0][1]).toBe('1');
    const link = new URL(buildPluginSourceUrl(plugin, content));
    expect(decodeURIComponent(link.hash.slice(1))).toBe(source.data.locator);
    expect(link.search).toBe('?page=reference');
    expect(decodeURIComponent(link.href)).not.toContain('生效值');
  });
  it('禁止远端来源、任意路径、可执行载荷和错误列数', () => {
    const table = source.data.preview.table;
    for (const part of [{ origin: 'https://example.org' }, {origin: 'http://localhost:4173/test'}, {locator:''},
      {preview:{ image:'data:image/svg+xml;base64,QQ==' }},
      {preview:{ image:'https://example.org/a.png' }},
      {preview:{ table: {...table, rows:[['x']]} }}, {preview:{table:{...table, total:0}}},
      {preview:{ table: {...table, heat:[[0, 1.1]]} }}]) {
      expect(() => parsePluginContent(plugin, {...source, data:{...source.data,...part}})).toThrow();
    }
    for (const localReference of [{origin:'https://example.org'}, {origin:'http://127.0.0.1:4183', path:'/data'}])
      expect(() => parsePluginManifest({...manifest, contentTypes:[{...manifest.contentTypes[0], localReference}]})).toThrow();
    expect(() => parsePluginManifest({...manifest, capabilities:[]})).toThrow();
  });
});
