import { GlobalWorkerOptions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export function researchPdfRenderOptions() {
  const resources = new URL(import.meta.env.BASE_URL + "pdfjs/", window.location.origin).href;
  return {
    enableXfa: false,
    cMapUrl: resources + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: resources + "standard_fonts/",
    wasmUrl: resources + "wasm/",
    iccUrl: resources + "iccs/",
    maxImageSize: 40_000_000,
    canvasMaxAreaInBytes: 64 * 1024 * 1024,
  };
}
