import { Image, Search, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { addResearchLibraryImage, imageLibraryNameLimit, mediaFileAccept, type ResearchLibraryImage } from '../domain/researchMedia.ts';
import { mediaBlockFileKind } from '../domain/researchMediaFormats.ts';
import { t } from '../i18n/locale.ts';
import { localizeMediaError } from '../i18n/mediaError.ts';
import { importResearchMediaBlock } from '../state/importResearchMediaBlock.ts';
import { useResearchLibrary } from '../state/useResearchNotebook.ts';
import { useLibraryWorkspace } from '../state/LibraryWorkspaceContext.ts';
import { researchImageDragType } from '../state/researchImageDrag.ts';
import DeviceInspectorModal from './DeviceInspectorModal.tsx';
import { refreshResearchMediaAsset, useResearchMediaSource } from './useResearchMediaSource.ts';
import './ResearchImageLibrary.css';

const pageSize = 24;

function ImageThumbnail({ image, onOpen, libraryId }: { image: ResearchLibraryImage; onOpen: () => void; libraryId?: string }) {
  const view = useResearchMediaSource({ type: 'asset', assetId: image.assetId });
  return <li>
    <button type="button" className="research-image-library-item" aria-label={libraryId ? t`预览图片 ${image.name}` : undefined} title={image.name}
      draggable={!!libraryId} onClick={onOpen} onDragStart={event => {
        if (!libraryId) return;
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData(researchImageDragType, JSON.stringify([libraryId, image.assetId]));
      }}>
      <span className="research-image-library-thumbnail">
        {view.previewUrl ? <img src={view.previewUrl} alt="" draggable={false} loading="lazy" decoding="async" /> : <Image size={20} aria-hidden="true" />}
      </span>
      <span className="research-image-library-name">{image.name}</span>
    </button>
  </li>;
}

export function ResearchLibraryImagePicker({ onSelect, onClose }: {
  onSelect: (image: ResearchLibraryImage) => void;
  onClose: () => void;
}) {
  const { notebook } = useResearchLibrary();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const search = query.trim().toLocaleLowerCase();
  const matches = (notebook.imageLibrary ?? []).filter(image => image.name.toLocaleLowerCase().includes(search));
  return <DeviceInspectorModal open title={t('从图片库选择')} className="research-library-image-picker" onClose={onClose}>
    <input type="search" data-ui="search-input" aria-label={t('搜索图片')} placeholder={t('搜索图片')}
      value={query} onChange={event => { setQuery(event.target.value); setLimit(pageSize); }} autoFocus />
    {matches.length ? <ul className="research-image-library-grid">
      {matches.slice(0, limit).map(image => <ImageThumbnail key={image.assetId} image={image} onOpen={() => onSelect(image)} />)}
    </ul> : <p>{search ? t('没有匹配的图片') : t('图片库为空。')}</p>}
    {matches.length > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>{t('加载更多')}</button>}
  </DeviceInspectorModal>;
}

export default function ResearchImageLibrary({ onOpenImage }: {
  onOpenImage: (image: ResearchLibraryImage) => void;
}) {
  const { notebook, directory, controller, busy } = useResearchLibrary();
  const { profile } = useLibraryWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const operation = useRef<AbortController | null>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [progress, setProgress] = useState<{ current: number; total: number }>();
  const [errors, setErrors] = useState<{ name: string; message: string }[]>([]);
  const entries = notebook.imageLibrary ?? [];
  const search = query.trim().toLocaleLowerCase();
  const matches = entries.filter(image => image.name.toLocaleLowerCase().includes(search));

  useEffect(() => () => operation.current?.abort(), [controller, directory]);

  const importImages = async (files: File[]) => {
    if (operation.current || busy || !files.length) return;
    const abort = new AbortController();
    operation.current = abort;
    setErrors([]);
    const failures: { name: string; message: string }[] = [];
    try {
      for (const [index, file] of files.entries()) {
        setProgress({ current: index + 1, total: files.length });
        try {
          if (mediaBlockFileKind(file) !== 'image') throw new Error('请选择图片或 Adobe Illustrator 文件。');
          const media = await importResearchMediaBlock(file, directory, abort.signal, 'image');
          if (abort.signal.aborted) return;
          const live = controller.getSnapshot();
          if (live.directory !== directory || live.busy) {
            failures.push({ name: file.name, message: '资料库目录已更改，请在新目录中重新插入媒体。' });
            break;
          }
          const image = {
            assetId: media.source.assetId,
            name: file.name.trim().slice(0, imageLibraryNameLimit) || file.name,
            ...(media.illustratorOriginal ? { originalAssetId: media.illustratorOriginal.assetId } : {}),
          };
          controller.setState(current => {
            const images = addResearchLibraryImage(current.imageLibrary ?? [], image);
            return images === current.imageLibrary ? current : { ...current, imageLibrary: images };
          });
          refreshResearchMediaAsset(directory, image.assetId);
          if (image.originalAssetId) refreshResearchMediaAsset(directory, image.originalAssetId);
        } catch (cause) {
          if (abort.signal.aborted) return;
          failures.push({ name: file.name, message: cause instanceof Error ? cause.message : '图片导入失败。' });
        }
      }
    } finally {
      operation.current = null;
      setProgress(undefined);
      if (!abort.signal.aborted) setErrors(failures);
    }
  };
  return <aside id="research-image-library-sidebar" className="research-notebook-sidebar research-image-library" aria-label={t('图片库')}>
    <div className="research-note-list-tools">
      <div className="research-note-search-row">
        <label className="research-note-search">
          <Search size={13} aria-hidden="true" />
          <input type="search" data-ui="search-input" aria-label={t('搜索图片')} placeholder={t('搜索图片')} value={query}
            onChange={event => { setQuery(event.target.value); setLimit(pageSize); }} />
        </label>
        <button type="button" data-ui="icon-action" className="research-note-filter-button" disabled={busy || !!progress}
          aria-label={t('导入图片')} title={t('导入图片')} onClick={() => input.current?.click()}><Upload size={15} aria-hidden="true" /></button>
        <input ref={input} type="file" multiple hidden accept={`${mediaFileAccept('image')},.ai`} aria-label={t('导入图片文件')}
          onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            void importImages(files);
          }} />
      </div>
    </div>
    <div className="research-image-library-scroll">
      {progress && <p role="status">{t`正在导入图片 ${progress.current}/${progress.total}…`}</p>}
      {errors.length > 0 && <ul className="research-image-library-errors" role="alert">
        {errors.map(({ name, message }, index) => <li key={index}>{name} · {localizeMediaError(message)}</li>)}
      </ul>}
      {matches.length ? <ul className="research-image-library-grid">
        {matches.slice(0, limit).map(image => <ImageThumbnail key={image.assetId} image={image} libraryId={profile.id} onOpen={() => onOpenImage(image)} />)}
      </ul> : !progress && <p>{search ? t('没有匹配的图片') : t('图片库为空。')}</p>}
      {matches.length > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>{t('加载更多')}</button>}
    </div>
  </aside>;
}
