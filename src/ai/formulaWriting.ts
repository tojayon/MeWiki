import type { FormulaPart } from '../domain/researchDictionary.ts';

// Inspect AI output only. A matrix or cases expression owns its internal rows,
// while display environments would hide the editor's row and caret boundaries.
function needsNativeParts(tex: string): boolean {
  let environmentDepth = 0, groups = 0, previous = '';
  const fragment = tex.trim();
  const tokens = /%[^\r\n]*|\\(begin|end)\s*\{\s*([a-zA-Z]+)\*?\s*\}|\\[a-zA-Z]+|\\[\s\S]|[^\s]/gu;
  for (const [token, edge, name] of tex.matchAll(tokens)) {
    if (token.startsWith('%')) continue;
    if (edge === 'begin') {
      if (/^(?:align|aligned|alignat|alignedat|gather|gathered|split|multline|equation|eqnarray)$/.test(name)) return true;
      environmentDepth++;
    } else if (edge === 'end') environmentDepth--;
    else if (environmentDepth === 0) {
      if (['&', '\\\\', '\\cr', '\\newline'].includes(token)) return true;
      // Ignore operators inside command arguments and scripts (e.g. K_*, x^{n-1}).
      // Extra braces around the entire expression don't make it a local atom.
      if (token === '{' && !previous) continue;
      if (token === '{') groups++;
      else if (token === '}') groups = Math.max(0, groups - 1);
      else if (!groups && previous !== '^' && previous !== '_' && token !== fragment &&
          /^(?:[=<>+−*/-]|\\(?:leq?|geq?|neq?|approx|equiv|times|cdot|pm|mp|implies|iff))$/.test(token)) return true;
    }
    previous = token;
  }
  return false;
}

/** Preserve each unchanged legacy fragment once. New copies must be editable. */
export function assertEditableFormulaParts(parts: FormulaPart[], previous: FormulaPart[] | undefined, maxParts: number) {
  const retained = new Map<string, number>();
  for (const part of previous ?? []) {
    if (part.type === 'latex') retained.set(part.tex, (retained.get(part.tex) ?? 0) + 1);
  }
  for (const [index, part] of parts.entries()) {
    if (part.type !== 'latex') continue;
    const remaining = retained.get(part.tex) ?? 0;
    if (remaining) { retained.set(part.tex, remaining - 1); continue; }
    if (needsNativeParts(part.tex)) {
      throw new Error('公式 parts[' + index + '] 中的 latex 项包含整式或排版标记，光标无法逐项定位。' +
        '请按 get_edit_schema 的 formulaExample 拆成 symbol、operator 和局部 latex，用 lineBreak 换行、alignmentPoint 对齐。' +
        '每块最多 ' + maxParts + ' 项，过长的推导按步骤分块。');
    }
  }
}
