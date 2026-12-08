export interface AiImage {
  mediaType: 'image/png' | 'image/jpeg';
  data: string;
}

// Limits are measured on the base64 data carried by the chat endpoint and snapshots.
export const AI_IMAGE_COUNT_LIMIT = 4;
export const AI_IMAGE_SIZE_LIMIT = 768 * 1024;
export const AI_IMAGE_TOTAL_LIMIT = 2 * 1024 * 1024;
export const AI_CONVERSATION_IMAGE_LIMIT = 16 * 1024 * 1024;

export const aiImageUrl = (image: AiImage) => `data:${image.mediaType};base64,${image.data}`;
export const aiImageSize = (images?: AiImage[]) => images?.reduce((sum, image) => sum + image.data.length, 0) ?? 0;

export function restoreAiImages(value: unknown): AiImage[] | undefined {
  if (!Array.isArray(value) || value.length > AI_IMAGE_COUNT_LIMIT) return;
  const images: AiImage[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return;
    const { mediaType, data } = item as Partial<AiImage>;
    if ((mediaType !== 'image/png' && mediaType !== 'image/jpeg') || typeof data !== 'string' ||
      data.length < 16 || data.length > AI_IMAGE_SIZE_LIMIT || data.length % 4 !== 0 ||
      /[^a-zA-Z0-9+/]/.test(data.replace(/={1,2}$/, '')) ||
      !(mediaType === 'image/png' ? data.startsWith('iVBORw0KGgo') : data.startsWith('/9j/'))) return;
    images.push({ mediaType, data });
  }
  if (aiImageSize(images) <= AI_IMAGE_TOTAL_LIMIT) return images;
}
