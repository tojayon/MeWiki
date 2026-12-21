import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { researchLibraryMediaAssetIds } from '../src/domain/researchMedia.ts';
import { assembleNotebook, notebookEntities } from './researchCloudNotebook.ts';
import { planCloudMerge, type SyncChange, type SyncChoices, type SyncEntity } from './researchCloudMerge.ts';
import { atomicWrite, ResearchLibraryError, type ResearchLibraryStore } from './researchLibraryStore.ts';
import type { ResearchMediaStore } from './researchMediaStore.ts';

const defaultOrigin = 'https://wiki.mecore.cc';
const api = '/api/v1/library-sync';
const assetLimit = 32 * 1024 * 1024;
const proof = /^[A-Za-z0-9_-]{43}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const hash = (value: string) => createHash('sha256').update(value).digest('base64url');
interface Target { instanceId: string; userId: string; libraryId: string; name: string; expiresAt: string }
interface Commit { operationId: string; changes: SyncChange[] }
interface PendingCommit { operation: Commit; local: SyncEntity[]; remote: SyncEntity[] }
interface Connection {
  directory: string;
  target: Target;
  token: string;
  baseline: SyncEntity[];
  localBaseline?: SyncEntity[];
  pendingCommit?: PendingCommit;
  confirmed: boolean;
  lastSync?: string;
}
interface Snapshot { version: number; sequence: number; library: { id: string }; entities: SyncEntity[] }
interface Pending { directory: string; device: string; expires: number }

export class ResearchCloudSync {
  private readonly pending = new Map<string, Pending>();
  private readonly running = new Set<string>();
  private readonly store: ResearchLibraryStore;
  private readonly media: ResearchMediaStore;
  private readonly origin: string;
  private readonly fetcher: typeof fetch;
  constructor(store: ResearchLibraryStore, media: ResearchMediaStore, origin = defaultOrigin, fetcher = globalThis.fetch) {
    this.store = store;
    this.media = media;
    this.origin = origin;
    this.fetcher = fetcher;
  }

  private async request(route: string, token?: string, method = 'GET', data?: object | Readable, size?: number) {
    const headers = new Headers(token ? { authorization: 'Bearer ' + token } : {});
    const streaming = data instanceof Readable;
    if (data) headers.set('content-type', streaming ? 'application/octet-stream' : 'application/json');
    if (size !== undefined) headers.set('content-length', String(size));
    let response: Response;
    try {
      response = await this.fetcher(this.origin + route, {
        method, headers, redirect: 'error', signal: AbortSignal.timeout(30000),
        ...(streaming ? { body: Readable.toWeb(data) as unknown as BodyInit, duplex: 'half' } :
          data ? { body: JSON.stringify(data) } : {}),
      });
    } catch {
      throw new ResearchLibraryError('云端暂不可用，本地修改已保留。', 503);
    } finally {
      if (data instanceof Readable) data.destroy();
    }
    if (!response.ok) {
      const details = await response.json().catch(() => null);
      throw new ResearchLibraryError(details?.error?.message ?? '云端同步请求失败。', response.status);
    }
    return response;
  }

  private async json<T>(route: string, token?: string, method?: string, data?: object | Readable, size?: number): Promise<T> {
    return (await this.request(route, token, method, data, size)).json() as Promise<T>;
  }

  private async local(id: string) {
    const current = await this.store.read(id);
    if (!current.directory || !current.file) throw new ResearchLibraryError('请先连接有效的本地资料库。', 409);
    return { directory: current.directory, file: current.file };
  }

  private async connection(id: string) {
    try {
      const value = JSON.parse(await readFile(this.store.cloudSyncFile(id), 'utf8')) as Connection;
      if (!value) return;
      if (!value.target || !uuid.test(value.target.libraryId) || !proof.test(value.token) || !Array.isArray(value.baseline))
        throw new ResearchLibraryError('云端同步配置无效。', 409);
      return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private save(id: string, value: Connection | null) {
    return atomicWrite(this.store.cloudSyncFile(id), value ? JSON.stringify(value) : 'null');
  }

  private async status(id: string) {
    const connection = await this.connection(id);
    const pending = this.pending.get(id);
    const canFinish = Boolean(pending && pending.expires > Date.now());
    if (!connection) return { phase: canFinish ? 'authorizing' : 'off' };
    const profile = (await this.store.catalog()).libraries.find(item => item.id === id);
    return { phase: profile?.directory === connection.directory ? connection.confirmed ? 'bound' : 'preview' : 'moved',
      target: connection.target.name, lastSync: connection.lastSync, canFinish };
  }

  async handle(id: string, input: Record<string, unknown>) {
    if (input.action === 'status') return this.status(id);
    if (this.running.has(id)) throw new ResearchLibraryError('此资料库正在同步。', 409);
    this.running.add(id);
    try {
      const existing = await this.connection(id);
      if (input.action === 'disconnect') {
        this.pending.delete(id);
        // Revoke first when possible. An expired grant has already lost access.
        if (existing) {
          try { await this.json(api + '/revoke', existing.token, 'POST', {}); }
          catch (error) {
            if (!(error instanceof ResearchLibraryError) || error.status !== 401) throw error;
          }
        }
        await this.save(id, null);
        return { phase: 'off' };
      }

      const local = await this.local(id);
      if (input.action === 'authorize') {
        if (existing && existing.directory !== local.directory)
          throw new ResearchLibraryError('请先解除之前的目录绑定。', 409);
        const device = randomBytes(32).toString('base64url');
        this.pending.set(id, { device, directory: local.directory, expires: Date.now() + 10 * 60_000 });
        return { ...await this.status(id), authorizationUrl: this.origin + '/library-sync/authorize?challenge=' + hash(device) };
      }
      if (input.action === 'exchange') {
        const pending = this.pending.get(id);
        if (!pending || pending.expires <= Date.now() || pending.directory !== local.directory)
          throw new ResearchLibraryError('请重新发起云端授权。', 409);
        const target = await this.json<Target>(api + '/exchange', undefined, 'POST', { device: pending.device, challenge: hash(pending.device) });
        if (!uuid.test(target.libraryId) || !uuid.test(target.instanceId) || typeof target.userId !== 'string' || typeof target.name !== 'string')
          throw new ResearchLibraryError('服务器返回了无效的绑定。', 502);
        if (existing && (existing.target.instanceId !== target.instanceId || existing.target.libraryId !== target.libraryId || existing.target.userId !== target.userId))
          throw new ResearchLibraryError('请重新授权原账户和云端资料库。', 409);
        const token = hash('mewiki-library-sync:' + pending.device);
        await this.save(id, { ...existing, directory: local.directory, target, token, baseline: existing?.baseline ?? [],
          confirmed: existing?.confirmed ?? false });
        this.pending.delete(id);
        return this.status(id);
      }
      if (!['preview', 'sync'].includes(String(input.action))) throw new ResearchLibraryError('无效的同步操作。');
      if (!existing || existing.directory !== local.directory)
        throw new ResearchLibraryError('本地资料库尚未绑定云端库。', 409);
      return await this.synchronize(id, local, existing, input);
    } finally {
      this.running.delete(id);
    }
  }

  private async synchronize(id: string, local: Awaited<ReturnType<ResearchCloudSync['local']>>, initial: Connection, input: Record<string, unknown>) {
    const { directory, file } = local;
    let connection = initial;
    const { token, target } = initial;
    const root = '/api/v1/libraries/' + target.libraryId;
    const currentTarget = await this.json<Target>(api + '/connection', token);
    if (currentTarget.instanceId !== target.instanceId || currentTarget.userId !== target.userId || currentTarget.libraryId !== target.libraryId)
      throw new ResearchLibraryError('云端资料库身份已变化，请重新核对绑定。', 409);
    if (connection.pendingCommit) {
      if (input.action === 'preview') throw new ResearchLibraryError('上次同步尚未确认，请点击立即同步重试。', 409);
      connection = await this.confirmCommit(id, root, connection);
    }
    const snapshot = await this.json<Snapshot>(root + '/snapshot', token);
    if (snapshot.version !== 1 || snapshot.library?.id !== target.libraryId || !Number.isSafeInteger(snapshot.sequence) ||
        !Array.isArray(snapshot.entities) || snapshot.entities.some(entity => !['note', 'symbol', 'term', 'map', 'settings'].includes(entity.type)))
      throw new ResearchLibraryError('云端快照格式无效。', 502);
    const projection = notebookEntities(file.notebook);
    const original = planCloudMerge(connection.baseline, projection, snapshot.entities, {}, connection.localBaseline);
    const revision = hash(JSON.stringify([file.revision, snapshot.sequence, target.libraryId, snapshot.entities]));
    const preview = {
      phase: connection.confirmed ? 'bound' : 'preview', target: target.name, lastSync: connection.lastSync,
      revision, push: original.push.length, pull: original.pull, conflicts: original.conflicts,
    };
    if (input.action === 'preview' || (input.revision !== undefined && input.revision !== revision) ||
        (!connection.confirmed || original.conflicts.length > 0) && input.revision !== revision) return preview;
    const choices: SyncChoices = {};
    if (input.choices && typeof input.choices === 'object') {
      for (const { key } of original.conflicts) {
        const choice = (input.choices as SyncChoices)[key];
        if (choice === 'local' || choice === 'remote') choices[key] = choice;
      }
    }
    const plan = original.conflicts.length ? planCloudMerge(connection.baseline, projection, snapshot.entities, choices, connection.localBaseline) : original;
    if (plan.conflicts.length) return preview;
    const notebook = assembleNotebook(plan.merged, file.notebook);
    const operation = { operationId: randomUUID(), changes: plan.push };
    if (Buffer.byteLength(JSON.stringify(operation)) > 8 * 1024 * 1024 || plan.push.length > 5000)
      throw new ResearchLibraryError('本批修改超过服务器单次保存上限。', 413);
    const remoteIds = new Set(researchLibraryMediaAssetIds(assembleNotebook(snapshot.entities, file.notebook)));
    if (plan.push.length || plan.pull || !connection.confirmed) {
      for (const assetId of researchLibraryMediaAssetIds(notebook)) {
        if (!await this.media.hasSyncAsset(directory, assetId)) {
          await this.download(root, token, directory, assetId);
        } else if (!remoteIds.has(assetId) || !connection.confirmed) {
          await this.upload(root, token, directory, assetId);
        }
      }
    }
    if ((await this.local(id)).file.revision !== file.revision)
      throw new ResearchLibraryError('本地资料刚刚更新，将在下一轮重新同步。', 409);
    if (plan.push.length) {
      const remote = plan.merged;
      const pending = { ...connection, pendingCommit: { operation, local: projection, remote } };
      await this.save(id, pending);
      connection = await this.confirmCommit(id, root, pending, true);
    }
    const changed = plan.pull > 0 && !isDeepStrictEqual(notebook, file.notebook);
    if (changed) await this.store.save({ directory, baseRevision: file.revision, notebook }, id);
    if (!connection.confirmed || connection.localBaseline || !isDeepStrictEqual(connection.baseline, plan.merged)) {
      const lastSync = new Date().toISOString();
      await this.save(id, { ...connection, baseline: plan.merged, localBaseline: undefined, confirmed: true, lastSync });
      return { phase: 'bound', target: target.name, lastSync, changed };
    }
    return { phase: 'bound', target: target.name, lastSync: connection.lastSync, changed };
  }

  private async confirmCommit(id: string, root: string, connection: Connection, propagateConflict = false) {
    const { pendingCommit, ...state } = connection;
    if (!pendingCommit) return connection;
    try {
      await this.json(root + '/commits', connection.token, 'POST', pendingCommit.operation);
    } catch (error) {
      if (!(error instanceof ResearchLibraryError) || ![400, 409, 413].includes(error.status)) throw error;
      await this.save(id, state);
      if (propagateConflict) throw error;
      return state;
    }
    const next = { ...state, confirmed: true, baseline: pendingCommit.remote, localBaseline: pendingCommit.local, lastSync: new Date().toISOString() };
    await this.save(id, next);
    return next;
  }

  private async upload(root: string, token: string, directory: string, id: string) {
    const source = await this.media.content(directory, id, false);
    if (source.size > assetLimit) throw new ResearchLibraryError('单个云端附件最多 32 MiB。', 413);
    const { upload } = await this.json<{ upload: { id: string; status: string } }>(root + '/assets/uploads', token, 'POST',
      { name: source.name.replaceAll(':', '_').slice(0, 200), mimeType: source.mimeType, size: source.size, sha256: id });
    if (!uuid.test(upload.id)) throw new ResearchLibraryError('云端附件登记无效。', 502);
    if (upload.status === 'published') return;
    await this.json(root + '/assets/uploads/' + upload.id + '/content', token, 'PUT', createReadStream(source.filename), source.size);
  }

  private async download(root: string, token: string, directory: string, id: string) {
    const route = root + '/assets/' + id;
    const { asset } = await this.json<{ asset: { id: string; name: string; mimeType: string; size: number } }>(route + '/metadata', token);
    if (asset.id !== id || !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > assetLimit)
      throw new ResearchLibraryError('云端附件大小或标识无效。', 502);
    const response = await this.request(route, token);
    if (!response.body || Number(response.headers.get('content-length')) !== asset.size) {
      await response.body?.cancel();
      throw new ResearchLibraryError('云端附件大小与登记不符。', 502);
    }
    await this.media.importSyncAsset(directory, Readable.fromWeb(response.body as ReadableStream<Uint8Array>), { ...asset, sha256: id });
  }
}
