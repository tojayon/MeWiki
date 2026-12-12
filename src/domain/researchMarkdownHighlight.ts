import type { Data, Parent, PhrasingContent, Root } from "mdast";

interface Highlight extends Parent {
  type: "highlight";
  children: PhrasingContent[];
  data: Data & { hName: "mark" };
}

declare module "mdast" {
  interface PhrasingContentMap {
    highlight: Highlight;
  }
  interface RootContentMap {
    highlight: Highlight;
  }
}

/** Recognize the exact inline tags while leaving all other HTML to the existing parser. */
export function applyMarkdownHighlights(tree: Root): Root {
  function visit(parent: Parent) {
    for (const child of parent.children) if ("children" in child) visit(child);
    const children: Parent["children"] = [];
    let open = -1;
    for (const child of parent.children) {
      if (child.type === "html" && child.value === "<mark>") open = children.length;
      if (child.type === "html" && child.value === "</mark>" && open >= 0) {
        const start = children[open].position?.start, end = child.position?.end;
        const contents = children.splice(open);
        if (contents.length > 1) {
          children.push({
            type: "highlight", children: contents.slice(1) as PhrasingContent[],
            data: { hName: "mark" }, position: start && end ? { start, end } : undefined,
          });
        } else children.push(...contents, child);
        open = -1;
      } else children.push(child);
    }
    parent.children = children;
  }
  visit(tree);
  return tree;
}

export function remarkMarkdownHighlights() {
  return applyMarkdownHighlights;
}
