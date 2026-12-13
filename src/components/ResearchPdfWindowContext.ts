import { createContext } from "react";
import type { ResearchMediaSource } from "../domain/researchMedia.ts";

export type ResearchPdfRequest = { source: ResearchMediaSource; name: string; page: number; returnFocus: HTMLElement };
export const ResearchPdfWindowContext = createContext<((request: ResearchPdfRequest) => void) | null>(null);
