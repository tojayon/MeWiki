import { describe, it, expect } from 'vitest';
import manifest from '../../../plugins/webbench-views/manifest.json';
import { parsePluginManifest } from './manifest.ts';
import { parsePluginContent, buildPluginSourceUrl } from './runtime.ts';
import { compareLocalRows, localData } from './localReference.ts';
import { inlineLocation } from './inlineLocation.ts';
const plugin = parsePluginManifest(manifest);
const source = {
  provider: plugin.id, schemaVersion: 1, contentType: 'parameter-set', title: '参数配置',
  data: { origin: 'http://127.0.0.1:4183', scope: '工况 C002', locator: '{"scope":"A&B?x#y"}',
    preview: { table: { columns: ['参数', '生效值'], total: 1, offset: 0, rows: [['状态','1']] } } }
};
describe('数据型本机引用', () => {
  it('位置选择需要内容类型显式声明，旧版清单继续支持卡片', () => {
    expect(plugin.contentTypes.find(item => item.id === 'parameter-set')?.localReference?.inline).toBe(true);
    expect(plugin.contentTypes.find(item => item.id === 'result-view')?.localReference?.inline).toBeUndefined();
    const localReference = { origin: source.data.origin, inline: 'true' };
    expect(() => parsePluginManifest({ ...manifest, contentTypes: [{ ...manifest.contentTypes[0], localReference }] })).toThrow();
  });
  it('空白显示文字采用完整路径，自定义文字和路径均不作为网址参数', () => {
    const label = 'E031 / P002 / C005 / R003';
    const locator = JSON.stringify({ v: 1, kind: 'position', at: { key: '名称 (A)&B#%' } });
    const value = { label, locator };
    const result = inlineLocation(source.data.origin, value, '   \t');
    expect(result).toMatchObject({ label, path: label });
    const target = new URL(result!.href);
    expect(target.origin).toBe(source.data.origin);
    expect(target.search).toBe('?page=reference');
    expect(target.hash).not.toContain(')');
    expect(decodeURIComponent(target.hash.slice(1))).toBe(locator);
    expect(inlineLocation(source.data.origin, value, ' 我的文字 ')).toEqual({ ...result, label: '我的文字' });
  });
  it('拒绝快照载荷、来源替换、无效定位串和多行标签', () => {
    const good = { label: 'E005', locator: '{"v":1,"kind":"position","at":{}}' };
    for (const patch of [
      { label: ' ' }, { label: '甲\n乙' }, { locator: 'not-json' }, { locator: 'a'.repeat(30001) },
      { locator: '{"kind":"parameter-set","v":1,"at":{}}' }, { locator: '{"v":2,"kind":"position","at":{}}' },
      { origin: 'https://elsewhere.example' }, { href: 'javascript:void(0)' }, { preview: {} },
    ]) expect(inlineLocation(source.data.origin, { ...good, ...patch }, '')).toBeNull();
    for (const address of ['https://example.com', 'http://localhost:4183/path', 'http://localhost:4183/?p=x'])
      expect(inlineLocation(address, good, '')).toBeNull();
  });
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
