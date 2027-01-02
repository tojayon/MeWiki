import { useLocale } from "../i18n/react.ts";
import { t } from "../i18n/locale.ts";
import { lazy, Suspense } from "react";
import type { ResearchRichContentBlock } from "../domain/researchRichContent.ts";

const ResearchCitationBlock = lazy(() => import("./ResearchCitationBlock.tsx"));
const ResearchDatasetBlock = lazy(() => import("./ResearchDatasetBlock.tsx"));
const ResearchDiagramBlock = lazy(() => import("./ResearchDiagramBlock.tsx"));
const ResearchFlowBlock = lazy(() => import("./ResearchFlowBlock.tsx"));

export default function ResearchRichBlock({ block, readOnly = false, staticView = false, onPatch }: {
  block: ResearchRichContentBlock; readOnly?: boolean; staticView?: boolean; onPatch: (patch: Partial<ResearchRichContentBlock>) => void;
}) {
  useLocale();
  return <Suspense fallback={<p role="status">{t("正在打开内容…")}</p>}>
    {block.type === "citation" ? <ResearchCitationBlock block={block} readOnly={readOnly} onPatch={onPatch} />
      : block.type === "dataset" ? <ResearchDatasetBlock block={block} readOnly={readOnly} onPatch={onPatch} />
        : block.type === "flow" ? <ResearchFlowBlock key={block.id} block={block} readOnly={readOnly} staticView={staticView} onPatch={onPatch} />
          : <ResearchDiagramBlock key={block.id} block={block} staticView={staticView} readOnly={readOnly} onPatch={onPatch} />}
  </Suspense>;
}
