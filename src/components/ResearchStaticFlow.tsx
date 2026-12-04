import type { ReactNode } from "react";
import { defaultCalloutAppearance } from "../domain/researchCallout.ts";
import { defaultFlowAppearance, flowLayout, flowStepName, numberedFlowStepName, type FlowLayout, type ResearchFlowBlock } from "../domain/researchFlow.ts";
import { t } from "../i18n/locale.ts";
import { AppearanceBorder, ResearchCalloutFrame } from "./ResearchCallout.tsx";
import ResearchTextBlock from "./ResearchTextBlock.tsx";
import "./ResearchFlowBlock.css";

export type FlowTextField = { kind: "title" } | { kind: "step"; id: string; field: "title" | "number" | "text" } | { kind: "edge"; id: string };

export default function ResearchStaticFlow({ block, renderText }: {
  block: ResearchFlowBlock;
  renderText?: (text: string, field: FlowTextField) => ReactNode;
}) {
  const layout = flowLayout(block);
  const steps = new Map(block.steps.map((step, index) => [step.id, { step, name: flowStepName(step, index, t("步骤")) }]));
  const names = new Map([...steps].map(([id, { step, name }]) => [id, numberedFlowStepName(step, name)]));
  const text = (value: string, field: FlowTextField) => renderText?.(value, field) ?? value;
  const render = (slot: FlowLayout): ReactNode => {
    if ("direction" in slot) return <>{render(slot.first)}{render(slot.second)}</>;
    const { step, name } = steps.get(slot.stepId)!;
    const label = <>{step.number && <>{text(step.number, { kind: "step", id: step.id, field: "number" })}{" "}</>}
      {step.title.trim() ? text(name, { kind: "step", id: step.id, field: "title" }) : name}</>;
    const body = renderText?.(step.text, { kind: "step", id: step.id, field: "text" });
    return <section key={step.id}><ResearchCalloutFrame appearance={step.appearance ?? defaultCalloutAppearance} label={label}>
      {body ?? <ResearchTextBlock value={step.text} kind="callout" markdownParagraphs label={t("步骤正文")} readOnly onChange={() => {}} />}
    </ResearchCalloutFrame></section>;
  };
  const appearance = block.appearance ?? defaultFlowAppearance;
  return <article className="research-flow-print research-flow-frame" style={{ backgroundColor: appearance.backgroundColor }}>
    <AppearanceBorder appearance={appearance} />
    <strong className="research-flow-print-title">{block.title ? text(block.title, { kind: "title" }) : t("流程块")}</strong>
    {layout && render(layout)}
    {!!block.edges.length && <ul>{block.edges.map(edge => <li key={edge.id}>
      {names.get(edge.source) + " → " + names.get(edge.target)}
      {edge.label && <>{" · "}{text(edge.label, { kind: "edge", id: edge.id })}</>}
    </li>)}</ul>}
  </article>;
}
