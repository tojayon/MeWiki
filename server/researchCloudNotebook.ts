import type { ResearchNotebookState } from '../src/domain/researchNotebook.ts';
import type { TheoryMapDocument } from '../src/domain/researchTheoryMap.ts';
import { assertResearchLibraryNotebook } from '../src/state/researchLibraryFile.ts';
import type { SyncEntity } from './researchCloudMerge.ts';

const deviceKeys = ['open', 'view', 'activeNoteId', 'activeSymbolId', 'activeTermId', 'noteFilters', 'foundationFilters', 'symbolFilters', 'librarySelections', 'theoryMap'];
const structuredKeys = ['version', 'notes', 'symbols', 'terms', 'theoryMaps', 'modelLibraryVersion', 'noteLibraryVersion'];
const mapWorkspaceKeys = ['version', 'activeMapId', 'documents', 'deletedMapIds', 'noteViewOpen', 'noteViews', 'unresolvedKnowledge'];
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const except = (value: object, keys: readonly string[]) => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));

/** Split only shared content. Do not run normalizers that could erase plugin data. */
export function notebookEntities(state: ResearchNotebookState): SyncEntity[] {
  assertResearchLibraryNotebook(state);
  const result: SyncEntity[] = [];
  for (const [type, items] of [['note', state.notes], ['symbol', state.symbols], ['term', state.terms ?? []]] as const)
    for (const item of items) result.push({ type, revision: 0, deleted: false, id: item.id, content: structuredClone(item) as unknown as Record<string, unknown> });
  for (const map of state.theoryMaps?.documents ?? []) result.push({ type: 'map', revision: 0, deleted: false, id: map.id, content: {
    ...structuredClone(map), view: { ...structuredClone(except(map.view, ['expandedNoteIds', 'showAllBlocks', 'selectedNodeId', 'layout'])),
      expandedNoteIds: [], showAllBlocks: false, layout: structuredClone(except(map.view.layout, ['viewport'])) },
  } });
  const notebook = Object.fromEntries(Object.entries(state).filter(([key]) => !deviceKeys.includes(key) && !structuredKeys.includes(key)));
  const mapExtensions = state.theoryMaps ? except(state.theoryMaps, mapWorkspaceKeys) : {};
  result.push({ type: 'settings', revision: 0, deleted: false, id: 'library', content: {
    ...(state.modelLibraryVersion === undefined ? {} : { modelLibraryVersion: state.modelLibraryVersion }),
    ...(state.noteLibraryVersion === undefined ? {} : { noteLibraryVersion: state.noteLibraryVersion }),
    extensions: { notebook, ...(Object.keys(mapExtensions).length ? { theoryMaps: structuredClone(mapExtensions) } : {}),
      ...(state.theoryMaps?.unresolvedKnowledge ? { unresolvedKnowledge: structuredClone(state.theoryMaps.unresolvedKnowledge) } : {}) },
  } });
  return result;
}

export function assembleNotebook(entities: readonly SyncEntity[], device: ResearchNotebookState): ResearchNotebookState {
  const alive = entities.filter(item => !item.deleted);
  const settings = alive.find(item => item.type === 'settings' && item.id === 'library')?.content ?? {};
  const extensions = record(settings.extensions) ? settings.extensions : {};
  const extra = record(extensions.notebook) ? Object.fromEntries(Object.entries(extensions.notebook).filter(([key]) => !deviceKeys.includes(key) && !structuredKeys.includes(key))) : {};
  const mapExtra = record(extensions.theoryMaps) ? except(extensions.theoryMaps, mapWorkspaceKeys) : {};
  const list = (type: string) => alive.filter(item => item.type === type).map(item => {
    if (!record(item.content) || item.content.id !== item.id) throw new Error('服务器内容身份无效，未打开资料库。');
    return structuredClone(item.content);
  });
  const maps = list('map').map(map => {
    const local = device.theoryMaps?.documents.find(item => item.id === map.id)?.view;
    if (!local) return map;
    const view = map.view as TheoryMapDocument['view'];
    return { ...map, view: { ...view, expandedNoteIds: local.expandedNoteIds, showAllBlocks: local.showAllBlocks,
      ...(local.selectedNodeId === undefined ? {} : { selectedNodeId: local.selectedNodeId }),
      layout: { ...view.layout, ...(local.layout.viewport === undefined ? {} : { viewport: local.layout.viewport }) } } };
  });
  const state = {
    ...extra, ...Object.fromEntries(deviceKeys.filter(key => own(device, key)).map(key => [key, (device as unknown as Record<string, unknown>)[key]])),
    version: 8, notes: list('note'), symbols: list('symbol'), terms: list('term'),
    ...(settings.modelLibraryVersion === undefined ? {} : { modelLibraryVersion: settings.modelLibraryVersion }),
    ...(settings.noteLibraryVersion === undefined ? {} : { noteLibraryVersion: settings.noteLibraryVersion }),
    ...((maps.length || device.theoryMaps) ? { theoryMaps: { ...mapExtra, version: 1, activeMapId: maps.some(map => map.id === device.theoryMaps?.activeMapId) ? device.theoryMaps!.activeMapId : maps[0]?.id ?? 'global', documents: maps,
      deletedMapIds: (device.theoryMaps?.deletedMapIds ?? []).filter(id => !maps.some(map => map.id === id)),
      noteViewOpen: device.theoryMaps?.noteViewOpen ?? false, noteViews: device.theoryMaps?.noteViews ?? {},
      ...(extensions.unresolvedKnowledge ? { unresolvedKnowledge: extensions.unresolvedKnowledge } : {}) } } : {}),
  };
  assertResearchLibraryNotebook(state);
  return state;
}
