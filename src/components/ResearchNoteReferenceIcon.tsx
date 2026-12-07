import { noteReferenceIconPaths } from './researchNoteReferenceIcons.ts';

export function ResearchNoteReferenceIcon({ kind = 'note' }: { kind?: keyof typeof noteReferenceIconPaths }) {
  return <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-note-reference-icon={kind}><path d={noteReferenceIconPaths[kind]} /></svg>;
}
