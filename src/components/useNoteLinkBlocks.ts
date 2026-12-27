import { useMemo, useState } from 'react';
import { flattenResearchBlocks } from '../domain/researchBlockTree.ts';
import { orderedNoteEmbedIds } from '../domain/researchNoteEmbed.ts';
import type { ResearchNote } from '../domain/researchNotebook.ts';

/** Keep unresolved ids visible until the user explicitly removes them. */
export function useNoteLinkBlocks(note?: ResearchNote, initial?: string[]) {
  const [ids, setIds] = useState(initial ?? []);
  const selection = useMemo(() => {
    if (!note || !ids.length) return { selected: [], missing: [] };
    const current = new Set(flattenResearchBlocks(note.blocks).map(block => block.id));
    return { selected: orderedNoteEmbedIds(note, ids), missing: ids.filter(id => !current.has(id)) };
  }, [note, ids]);
  return { ...selection, setIds, valid: selection.selected.length > 0 && !selection.missing.length };
}
