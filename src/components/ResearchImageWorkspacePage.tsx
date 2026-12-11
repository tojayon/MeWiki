import { Download, FilePlus2, FileText, Hash, NotebookText } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { t } from '../i18n/locale.ts';
import { researchMediaAssetIds, type ResearchLibraryImage } from '../domain/researchMedia.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { useResearchMediaSource } from './useResearchMediaSource.ts';
import './ResearchImageWorkspacePage.css';

const ResearchPdfReader = lazy(() => import('./ResearchPdfReader.tsx'));

export default function ResearchImageWorkspacePage({ image, state, canInsert, onInsert, onOpenNote }: {
  image: ResearchLibraryImage;
  state: ResearchNotebookState;
  canInsert: boolean;
  onInsert: (image: ResearchLibraryImage) => void;
  onOpenNote: (noteId: string) => void;
}) {
  const view = useResearchMediaSource({ type: 'asset', assetId: image.assetId });
  const original = useResearchMediaSource(image.originalAssetId ? { type: 'asset', assetId: image.originalAssetId } : undefined);
  const [showPdf, setShowPdf] = useState(false);
  const pdfUrl = showPdf ? original.originalUrl : undefined;
  const downloadUrl = image.originalAssetId ? original.originalUrl : view.originalUrl;
  const file = original.asset ?? view.asset;
  const notes = state.notes.filter(note => researchMediaAssetIds(note.blocks).includes(image.assetId) ||
    !!image.originalAssetId && researchMediaAssetIds(note.blocks).includes(image.originalAssetId));
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
  const createdAt = view.asset?.createdAt ? new Date(view.asset.createdAt).toLocaleString() : '';
  const size = file ? file.size < 1024
    ? number.format(file.size) + ' B'
    : file.size < 1024 * 1024
      ? number.format(file.size / 1024) + ' KB'
      : number.format(file.size / (1024 * 1024)) + ' MB' : '';
  return <section className="research-image-workspace-page" aria-label={t('图片详情') + ' ' + image.name}>
    <section className="research-image-workspace-visual" data-illustrator-pdf={!!pdfUrl || undefined} aria-label={t('图片预览')}>
      {pdfUrl ? <Suspense fallback={<p role="status">{t('正在打开 PDF…')}</p>}>
        <ResearchPdfReader key={pdfUrl} src={pdfUrl} name={image.name} size={original.asset?.size}
          referenceUrl={pdfUrl} illustratorFilename={original.asset?.name ?? image.name} />
      </Suspense> : view.previewUrl ? <img src={view.previewUrl} alt={image.name} /> : <p role="status">
        {view.loading ? t('正在读取') : view.error || t('图片原件未找到。')}
      </p>}
      <div className="research-image-workspace-actions">
        {original.originalUrl && <button type="button" aria-pressed={!!pdfUrl} onClick={() => setShowPdf(value => !value)}>
          <FileText size={15} aria-hidden="true" />{t('高清 PDF')}
        </button>}
        {downloadUrl && <a href={downloadUrl} download={image.name} aria-label={t('下载原件')} title={t('下载原件')}><Download size={16} /></a>}
        {canInsert && <button type="button" disabled={!view.asset || view.busy} onClick={() => onInsert(image)}>
          <FilePlus2 size={15} aria-hidden="true" />{t('插入到当前笔记')}
        </button>}
      </div>
    </section>
    <section className="research-image-workspace-details" aria-label={t('图片详细信息')}>
      <dl className="research-image-workspace-metadata">
        <div><dt>{t('文件名')}</dt><dd>{image.name}</dd></div>
        {file?.mimeType && <div><dt>{t('文件类型')}</dt><dd>{file.mimeType}</dd></div>}
        {size && <div><dt>{t('文件大小')}</dt><dd>{size}</dd></div>}
        {view.asset?.width && view.asset.height && <div><dt>{t('图片尺寸')}</dt><dd>{number.format(view.asset.width)} × {number.format(view.asset.height)} px</dd></div>}
        {file?.sha256 && <div><dt><Hash size={13} aria-hidden="true" />{t('SHA-256')}</dt><dd><code>{file.sha256}</code></dd></div>}
        {createdAt && <div><dt>{t('导入时间')}</dt><dd>{createdAt}</dd></div>}
        {image.originalAssetId && <div><dt>{t('原始文件')}</dt><dd>{original.asset?.name || t('Adobe Illustrator (.ai)')}</dd></div>}
      </dl>
      <section className="research-image-workspace-note-list" aria-label={t('插入图片的笔记')}>
        <h2><NotebookText size={16} aria-hidden="true" />{t('插入图片的笔记')}<span>{notes.length}</span></h2>
        {notes.length ? <ul>{notes.map(note => <li key={note.id}>
          <button type="button" onClick={() => onOpenNote(note.id)}>{note.title.trim() || t('未命名笔记')}</button>
        </li>)}</ul> : <p>{t('这张图片尚未插入笔记。')}</p>}
      </section>
      {!view.asset && view.error && <p className="research-image-workspace-error" role="alert">{view.error}</p>}
    </section>
  </section>;
}
