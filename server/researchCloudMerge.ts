import { isDeepStrictEqual } from 'node:util';

export type SyncType = 'note' | 'symbol' | 'term' | 'map' | 'settings';
export type SyncContent = Record<string, unknown>;
export interface SyncEntity { type: SyncType; id: string; revision: number; content: SyncContent | null; deleted: boolean }
export interface SyncChange { type: SyncType; id: string; baseRevision: number; content?: SyncContent; deleted?: true }
export type SyncChoices = Record<string, 'local' | 'remote'>;

const keyOf = ({ type, id }: SyncEntity) => JSON.stringify([type, id]);
const index = (items: SyncEntity[]) => new Map(items.map(item => [keyOf(item), item]));
const contentOf = (item?: SyncEntity) => item?.deleted ? null : item?.content ?? null;

export function planCloudMerge(previous: SyncEntity[], local: SyncEntity[], remote: SyncEntity[], choices: SyncChoices = {}, previousLocal = previous) {
  const base = index(previous), localBase = index(previousLocal), device = index(local), cloud = index(remote);
  const keys = new Set([...device.keys(), ...cloud.keys(), ...base.keys(), ...localBase.keys()]);
  const merged: SyncEntity[] = [], push: SyncChange[] = [];
  const conflicts: { key: string; id: string; type: SyncType; local: SyncContent | null; remote: SyncContent | null }[] = [];
  let pull = 0;
  for (const key of keys) {
    const deviceItem = device.get(key), cloudItem = cloud.get(key), old = base.get(key);
    const { type, id } = (deviceItem ?? cloudItem ?? old ?? localBase.get(key))!;
    const before = contentOf(old), left = contentOf(deviceItem), right = contentOf(cloudItem);
    let result = right;
    if (!isDeepStrictEqual(left, right)) {
      const deviceChanged = !isDeepStrictEqual(left, contentOf(localBase.get(key)));
      const cloudChanged = !isDeepStrictEqual(right, before);
      if (deviceChanged && !cloudChanged) result = left;
      else if (deviceChanged) {
        if (choices[key] === 'local') result = left;
        else if (choices[key] !== 'remote') {
          conflicts.push({ key, id, type, local: left, remote: right });
          continue;
        }
      }
      if (!isDeepStrictEqual(result, left)) pull++;
      if (!isDeepStrictEqual(result, right)) {
        const baseRevision = cloudItem?.revision ?? 0;
        push.push(result ? { type, id, baseRevision, content: result } : { type, id, baseRevision, deleted: true });
      }
    }
    if (result) merged.push({ type, id, revision: cloudItem?.revision ?? old?.revision ?? 0, content: result, deleted: false });
    else if (deviceItem || cloudItem || old || localBase.has(key))
      merged.push({ type, id, revision: cloudItem?.revision ?? old?.revision ?? 0, content: null, deleted: true });
  }
  return { merged, push, pull, conflicts };
}
