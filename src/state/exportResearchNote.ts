import { serializeResearchMarkdown, type ResearchNote } from '../domain/researchNotebook.ts';
import { isDeferredNote } from '../domain/researchNoteCatalog.ts';
import { t } from '../i18n/locale.ts';
import { downloadFile } from './downloadFile.ts';
import type { ResearchLibraryController } from './researchLibraryController.ts';
import { createBrowserMediaArchive, releaseBrowserMediaArchive } from './researchMediaArchive.ts';
import { researchMediaClient } from './researchMediaClient.ts';

type Format = 'md' | 'zip';
type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;

export function noteExportFilename(title: string, format: Format) {
  const cleaned = Array.from(title.trim(), char => char.charCodeAt(0) < 32 ? '-' : char)
    .slice(0, 100).join('').replace(/[\\/:*?"<>|]/g, '-').replace(/[. ]+$/, '');
  const stem = cleaned.replace(format === 'md' ? /\.md$/i : /\.zip$/i, '').replace(/[. ]+$/, '') || 'research-note';
  return (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem) ? '_' : '') + stem + '.' + format;
}

async function pickFile(filename: string, format: Format) {
  const desktop = document.documentElement.hasAttribute('data-mewiki-desktop');
  const host = window as Window & { showSaveFilePicker?: SavePicker };
  if (!desktop || typeof host.showSaveFilePicker !== 'function') return undefined;
  try {
    return await host.showSaveFilePicker({
      suggestedName: filename,
      types: [format === 'md'
        ? { description: 'Markdown', accept: { 'text/markdown': ['.md'] } }
        : { description: 'ZIP', accept: { 'application/zip': ['.zip'] } }],
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    if (error instanceof DOMException && error.name === 'NotSupportedError') return undefined;
    throw error;
  }
}

async function writeFile(file: FileSystemFileHandle, data: Blob | string) {
  let stream: ReadableStream<Uint8Array>;
  if (typeof data === 'string') {
    const response = await fetch(data, { cache: 'no-store', mode: 'same-origin' });
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('application/zip'))
      throw new Error(t('附件导出失败。'));
    stream = response.body;
  } else {
    stream = data.stream();
  }
  // pipeTo closes on success and aborts the temporary file on stream errors.
  try {
    await stream.pipeTo(await file.createWritable());
  } catch (error) {
    await stream.cancel().catch(() => {});
    throw error;
  }
}

export async function exportResearchNote(controller: ResearchLibraryController, note: ResearchNote, format: Format) {
  const filename = noteExportFilename(note.title, format);
  // The picker requires transient user activation. Open it before reading or packing attachments.
  const file = await pickFile(filename, format);
  if (file === null) return t('已取消导出');
  controller.commitSettingsDrafts();
  const { notebook, directory } = controller.getSnapshot();
  const current = notebook.notes.find(item => item.id === note.id);
  if (!current || isDeferredNote(current)) throw new Error(t('笔记正文尚未读取。'));

  let data: Blob | string;
  if (format === 'md') {
    const text = serializeResearchMarkdown(current, notebook.symbols, notebook.notes, notebook.terms, notebook.literature);
    data = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  } else {
    const snapshot = await controller.completeNotebook();
    data = directory
      ? await researchMediaClient.export(directory, snapshot, 'markdown', current.id)
      : await createBrowserMediaArchive(snapshot, 'markdown', current.id);
  }
  const release = () => {
    if (format === 'zip' && typeof data !== 'string') void releaseBrowserMediaArchive(data).catch(() => {});
  };
  if (file) {
    try {
      await writeFile(file, data);
      return t`已保存 ${file.name}`;
    } finally { release(); }
  }
  const url = typeof data === 'string' ? data : URL.createObjectURL(data);
  try {
    const result = await downloadFile(url, filename);
    if (result === 'interrupted') throw new Error(t('下载中断或已取消，请重新导出。'));
    if (result === 'unknown') throw new Error(t('未收到桌面下载状态，请检查下载列表。'));
    if (result === 'saved') return t('笔记已保存到下载目录。');
    return t`已请求下载 ${filename}`;
  } finally {
    if (typeof data !== 'string') window.setTimeout(() => { URL.revokeObjectURL(url); release(); }, 60000);
  }
}
