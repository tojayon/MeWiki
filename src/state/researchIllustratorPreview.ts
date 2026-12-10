import { getDocument, type RenderTask } from "pdfjs-dist";
import { BROWSER_MEDIA_BYTES } from "../domain/researchMedia.ts";
import { mediaHeaderInfo } from "../domain/researchMediaFormats.ts";
import { researchPdfRenderOptions } from "./researchPdfEngine.ts";

const missingPdf = "此 Illustrator 文件没有可读取的 PDF 兼容内容。请在 Illustrator 中勾选“创建 PDF 兼容文件”后重新保存。";

export async function renderIllustratorPreview(file: File, signal: AbortSignal): Promise<File> {
  if (file.size > BROWSER_MEDIA_BYTES) throw new Error("Illustrator 图片预览最多支持 100 MB。较大的文件可作为普通附件插入。");
  try {
    mediaHeaderInfo(new Uint8Array(await file.slice(0, 1024).arrayBuffer()), "application/pdf");
  } catch {
    throw new Error(missingPdf);
  }
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  const task = getDocument({ data, ...researchPdfRenderOptions(), stopAtErrors: true });
  let rendering: RenderTask | undefined;
  let destruction: Promise<void> | undefined;
  const destroy = () => destruction ??= task.destroy().catch(() => {});
  const cancel = () => { rendering?.cancel(); void destroy(); };
  lifetime.addEventListener("abort", cancel, { once: true });
  const canvas = document.createElement("canvas");
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(1);
    const text = (await page.getTextContent()).items.map(item => "str" in item ? item.str : "").join(" ");
    // Illustrator can store a valid PDF containing only this compatibility notice.
    if (/Adobe Illustrator\s+File/i.test(text) && /saved\s+without\s+PDF\s+Content/i.test(text)) throw new Error(missingPdf);
    lifetime.throwIfAborted();
    const { width, height } = page.getViewport({ scale: 1 });
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error(missingPdf);
    const viewport = page.getViewport({ scale: Math.min(2, 2400 / Math.max(width, height)) });
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    rendering = page.render({ canvas, viewport, background: "#ffffff" });
    await rendering.promise;
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    lifetime.throwIfAborted();
    if (!png) throw new Error(missingPdf);
    return new File([png], file.name.replace(/\.ai$/i, ".preview.png"), { type: "image/png" });
  } catch {
    signal.throwIfAborted();
    if (lifetime.aborted) throw new Error("Illustrator 预览生成超时。请尝试简化画板，或插入普通附件。");
    throw new Error(missingPdf);
  } finally {
    lifetime.removeEventListener("abort", cancel);
    await destroy();
    canvas.width = canvas.height = 0;
  }
}
