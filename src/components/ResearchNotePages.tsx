import { Fragment, useMemo, type ReactNode } from "react";
import { isResearchPageBreak } from "../domain/researchDecoration.ts";
import type { ResearchNotebookBlock } from "../domain/researchNotebook.ts";
import { t } from "../i18n/locale.ts";
import "./ResearchNotePages.css";

function splitPages(blocks: ResearchNotebookBlock[], separateSections: boolean) {
  const pages: { start?: ResearchNotebookBlock; blocks: ResearchNotebookBlock[] }[] = [{ blocks: [] }];
  for (const block of blocks) {
    if (isResearchPageBreak(block) && !(separateSections && block.section)) pages.push({ start: block, blocks: [] });
    else pages[pages.length - 1].blocks.push(block);
  }
  return pages;
}

export default function ResearchNotePages({ blocks, paged, readOnly, renderBlock, renderFlow, children }: {
  blocks: ResearchNotebookBlock[];
  paged: boolean;
  readOnly: boolean;
  renderBlock: (block: ResearchNotebookBlock) => ReactNode;
  renderFlow?: (blocks: ResearchNotebookBlock[]) => ReactNode;
  children: ReactNode;
}) {
  const separateSections = !!renderFlow;
  const pages = useMemo(() => paged ? splitPages(blocks, separateSections) : null, [paged, blocks, separateSections]);
  const rows = (items: ResearchNotebookBlock[]) => renderFlow ? renderFlow(items) : items.map(block => renderBlock(block));
  const classes = "research-note-blocks research-note-blocks-with-controls";
  if (!pages) return <div className={classes}>{rows(blocks)}{children}</div>;
  return <div className="research-note-pages">
    {pages.map(({ start, blocks: items }, index) => <Fragment key={start ? "break:" + start.id : "first"}>
      {start && <div className="research-sheet-boundary">
        {readOnly
          ? <span data-block-id={start.id} tabIndex={-1} className="research-sheet-anchor" aria-label={t("分页符")} />
          : renderBlock(start)}
      </div>}
      <article className="research-note-sheet" aria-label={t`第 ${index + 1} 页`} data-note-page={index + 1}>
        <div className={classes}>
          {rows(items)}
          {index === pages.length - 1 && children}
        </div>
        <div className="research-sheet-number" aria-hidden="true">{index + 1} / {pages.length}</div>
      </article>
    </Fragment>)}
  </div>;
}
