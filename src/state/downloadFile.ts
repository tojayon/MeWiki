export type DownloadProgress = { loaded: number; total: number };

/** The Windows shell reports only same-origin blob and media export downloads. */
export async function downloadFile(url: string, filename: string, onProgress?: (value: DownloadProgress) => void) {
  const source = new URL(url, location.href);
  const desktop = document.documentElement.hasAttribute('data-mewiki-backup-progress');
  const id = source.pathname.split('/').at(-1);
  if (desktop && source.protocol === 'http:') source.searchParams.set('desktopBackup', '1');
  const link = document.createElement('a');
  link.href = source.href;
  link.download = filename;
  const start = () => {
    document.body.append(link);
    try { link.click(); } finally { link.remove(); }
  };
  if (!desktop) {
    start();
    return 'requested' as const;
  }
  return new Promise<'saved' | 'interrupted' | 'unknown'>((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timeout);
      window.removeEventListener('mewiki-backup-download', receive);
    };
    const receive = (event: Event) => {
      const progress = (event as CustomEvent<DownloadProgress & { id: string; state: string }>).detail;
      if (!progress || progress.id !== id) return;
      if (progress.state === 'writing') {
        window.clearTimeout(timeout);
        onProgress?.({ loaded: Math.max(0, progress.loaded), total: Math.max(0, progress.total) });
      } else if (progress.state === 'complete' || progress.state === 'failed') {
        cleanup();
        resolve(progress.state === 'complete' ? 'saved' : 'interrupted');
      }
    };
    const timeout = window.setTimeout(() => { cleanup(); resolve('unknown'); }, 30000);
    window.addEventListener('mewiki-backup-download', receive);
    try { start(); } catch (error) { cleanup(); reject(error); }
  });
}
