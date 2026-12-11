import { expect, it } from 'vitest';
import { planCloudMerge, type SyncEntity } from './researchCloudMerge.ts';

const note = (id: string, title: string, revision = 1): SyncEntity => ({ type: 'note', id, revision, content: { id, title }, deleted: false });

it('keeps cloud-only notes at first binding and uploads local-only notes', () => {
  const plan = planCloudMerge([], [note('a', 'local')], [note('b', 'remote')]);
  expect(plan.conflicts).toEqual([]);
  expect(plan.push.map(item => item.id)).toEqual(['a']);
  expect(plan.merged.map(item => item.id)).toEqual(['a', 'b']);
});

it('detects delete/edit conflicts and resolves against the latest remote revision', () => {
  const base = [note('a', 'old')];
  const remote = [note('a', 'changed', 2)];
  const conflict = planCloudMerge(base, [], remote);
  expect(conflict.conflicts).toMatchObject([{ id: 'a', local: null, remote: { title: 'changed' } }]);
  expect(planCloudMerge(base, [], remote, { '["note","a"]': 'local' }).push).toEqual([{ id: 'a', type: 'note', baseRevision: 2, deleted: true }]);
});

it('does not replay a change already committed before an interrupted acknowledgement', () => {
  expect(planCloudMerge([note('a', 'old')], [note('a', 'new')], [note('a', 'new', 2)]).push).toEqual([]);
});

it('retains deletion tombstones in the next synchronization baseline', () => {
  const result = planCloudMerge([note('a', 'old')], [], [note('a', 'old')]);
  expect(result.push).toMatchObject([{ id: 'a', baseRevision: 1, deleted: true }]);
  expect(result.merged).toMatchObject([{ id: 'a', deleted: true }]);
});

it('never silently chooses between different first-binding contents with the same entity ID', () => {
  const result = planCloudMerge([], [note('a', 'local')], [note('a', 'cloud')]);
  expect(result.conflicts).toMatchObject([{ id: 'a', local: { title: 'local' }, remote: { title: 'cloud' } }]);
});
