import type { ResearchLibraryImage } from "../domain/researchMedia.ts";

export const researchImageDragType = "application/x-mewiki-library-image";

export function readResearchImageDrag(transfer: DataTransfer, libraryId: string, images: readonly ResearchLibraryImage[] | undefined) {
  try {
    const payload: unknown = JSON.parse(transfer.getData(researchImageDragType));
    if (Array.isArray(payload) && payload[0] === libraryId && typeof payload[1] === "string") {
      return images?.find(image => image.assetId === payload[1]);
    }
  } catch { /* Ignore missing or malformed drag data. */ }
}
