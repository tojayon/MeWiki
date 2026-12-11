import { t } from '../i18n/locale.ts';

export interface CloudConflict {
  key: string;
  id: string;
  type: string;
  local: Record<string, unknown> | null;
  remote: Record<string, unknown> | null;
}

export interface CloudSyncStatus {
  phase: 'off' | 'authorizing' | 'preview' | 'bound' | 'moved';
  target?: string;
  lastSync?: string;
  canFinish?: boolean;
  authorizationUrl?: string;
  revision?: string;
  push?: number;
  pull?: number;
  conflicts?: CloudConflict[];
  changed?: boolean;
}

export async function requestCloudSync(libraryId: string, action: string, options: { revision?: string; choices?: Record<string, 'local' | 'remote'> } = {}): Promise<CloudSyncStatus> {
  const response = await fetch('/api/research-library/cloud-sync?library=' + encodeURIComponent(libraryId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-WebBench-Request': 'research-library' },
    body: JSON.stringify({ action, ...options }),
    cache: 'no-store',
    signal: AbortSignal.timeout(180000),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || t('云端同步请求失败。'));
  return value;
}

export const cloudSyncEvent = 'mewiki:cloud-sync-status';
