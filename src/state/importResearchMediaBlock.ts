import { mediaKindFromMime, validateMediaFile, type ResearchMediaAssetSource, type ResearchMediaBlock, type ResearchMediaKind } from "../domain/researchMedia.ts";
import { isIllustratorFile } from "../domain/researchMediaFormats.ts";
import { researchMediaClient, type MediaProgressListener } from "./researchMediaClient.ts";
import { browserMediaStore } from "./researchMediaStorage.ts";

type ImportedMedia = Pick<ResearchMediaBlock, "kind" | "illustratorOriginal"> & { source: ResearchMediaAssetSource };

export async function importResearchMediaBlock(file: File, directory: string | null, signal: AbortSignal, kind?: ResearchMediaKind, onProgress?: MediaProgressListener): Promise<ImportedMedia> {
  const save = (input: File) => directory
    ? researchMediaClient.upload(directory, input, onProgress, signal)
    : browserMediaStore.put(input, onProgress, signal);
  if ((!kind || kind === "image") && isIllustratorFile(file)) {
    validateMediaFile(file, "file");
    onProgress?.({ phase: "rendering", loaded: 0, total: 0 });
    const { renderIllustratorPreview } = await import("./researchIllustratorPreview.ts");
    const png = await renderIllustratorPreview(file, signal);
    signal.throwIfAborted();
    const original = await save(new File([file], file.name, { type: "application/octet-stream" }));
    const preview = await save(png);
    return { kind: "image", source: { type: "asset", assetId: preview.id }, illustratorOriginal: { type: "asset", assetId: original.id } };
  }
  validateMediaFile(file, kind);
  const asset = await save(file);
  return { kind: kind ?? mediaKindFromMime(asset.mimeType)!, source: { type: "asset", assetId: asset.id }, illustratorOriginal: undefined };
}
