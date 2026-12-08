import { t } from '../i18n/locale.ts';
import { AI_IMAGE_SIZE_LIMIT, type AiImage } from './images.ts';

const clipboardFormats = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp']);

export async function prepareAiClipboardImage(file: File): Promise<AiImage> {
  if (!clipboardFormats.has(file.type)) throw new Error(t('请粘贴 PNG、JPEG、WebP、GIF 或 BMP 图片。'));
  if (file.size > 20 * 1024 * 1024) throw new Error(t('原始截图超过 20 MiB，请裁剪后重新粘贴。'));
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error(t('无法读取剪贴板图片，请重新截图后粘贴。')); });
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error(t('无法读取剪贴板图片，请重新截图后粘贴。'));
    let scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 5; attempt++, scale *= 0.8) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const mediaType of ['image/png', 'image/jpeg'] as const) {
        const url = canvas.toDataURL(mediaType, 0.88);
        const prefix = `data:${mediaType};base64,`;
        if (url.startsWith(prefix) && url.length - prefix.length <= AI_IMAGE_SIZE_LIMIT) return { mediaType, data: url.slice(prefix.length) };
      }
    }
    throw new Error(t('截图压缩后仍然过大，请裁剪后重新粘贴。'));
  } finally { bitmap.close(); }
}
