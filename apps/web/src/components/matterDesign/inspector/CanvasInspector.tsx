import { useGT, plural, part } from "gt-react";
import { DropletsIcon, FrameIcon, ImageIcon, TypeIcon } from "lucide-react";
import type { PointerEvent } from "react";

import { cn } from "~/lib/utils";
import { ScrollArea } from "../../ui/scroll-area";
import { selectionKey } from "../canvasStores";
import { CanvasComponentSection } from "../components/CanvasComponentSection";
import { canvasTextSession, INSPECTOR_ROOT_ATTRIBUTE } from "../editor/canvasTextSession";
import { DeferredCanvasEditor } from "../editor/CanvasEditorContext";
import { SvgLayerIcon } from "../editor/CanvasLayersPanel";
import { LivePageSection } from "../compare/LivePageSection";
import { FiltersSection, InnerShadowSection, ShadowSection } from "./EffectSections";
import { ExportSection } from "./ExportSection";
import { CanvasHandoffSection } from "../handoff/CanvasHandoffDialog";
import { FillSection } from "./FillSection";
import { BreakpointOverridesSection, BreakpointsSection } from "./BreakpointsSection";
import { LayoutGridSection } from "./LayoutGridSection";
import { FrameTokensSection } from "./FrameTokensSection";
import { LayoutSection } from "./LayoutSection";
import { PageSection } from "./PageSection";
import { PathSections } from "./PathSections";
import { CanvasInspectorTabs, PrototypeSection, useCanvasInspectorTab } from "./PrototypeSection";
import { SelectionColorsSection } from "./SelectionColorsSection";
import { ShaderSection } from "./ShaderSection";
import {
  BlendingSection,
  BorderSection,
  OtherStylesSection,
  OutlineSection,
  RadiusSection,
  SvgSection,
} from "./StyleSections";
import { TextSection, TextStrokeSection, UnderlineSection } from "./TextSection";
import { TokensSection } from "./TokensSection";
import { selectionKind, selectionName, useInspectorModel } from "./useInspectorModel";

/** The same glyphs as the layers panel rows. */
const KIND_ICONS = {
  frame: FrameIcon,
  container: FrameIcon,
  image: ImageIcon,
  text: TypeIcon,
  svg: SvgLayerIcon,
  shader: DropletsIcon,
} as const;

/**
 * Marks the inspector, and presses inside it (React delivers its portaled popups' presses here
 * too): a text edit stays open while the inspector styles its range.
 */
const inspectorRoot = {
  [INSPECTOR_ROOT_ATTRIBUTE]: "",
  onPointerDownCapture: (event: PointerEvent) => canvasTextSession.notePress(event.nativeEvent),
};

/**
 * The inspector column. With nothing selected it shows the Page section and the work's tokens.
 * `selectionRow` adds a 40px row naming what is selected (the side pane, which has no layers
 * panel to name it); a read-only work gets the row in either case, to say why nothing can be
 * edited.
 */
export function CanvasInspector({
  className,
  selectionRow = false,
}: {
  className?: string;
  selectionRow?: boolean;
}) {
  // A selection outlines on the canvas first; the inspector follows in a deferred render.
  return (
    <DeferredCanvasEditor
      fallback={<div className={cn("flex min-h-0 flex-col text-foreground", className)} />}
    >
      <InspectorBody className={className} selectionRow={selectionRow} />
    </DeferredCanvasEditor>
  );
}

function InspectorBody({
  className,
  selectionRow,
}: {
  className: string | undefined;
  selectionRow: boolean;
}) {
  const gt = useGT();
  const model = useInspectorModel();
  const tab = useCanvasInspectorTab();
  const kind = model.targets.length > 0 ? selectionKind(model) : null;
  const Icon = kind ? KIND_ICONS[kind.kind] : null;
  const name =
    model.targets.length === 0
      ? null
      : (selectionName(model) ??
        gt`${plural(
          { count: model.targets.length },
          {
            one: part`${{ count: model.targets.length }} selected`,
            other: part`${{ count: model.targets.length }} selected`,
          },
        )}`);
  const named = selectionRow && name !== null;
  const topRow =
    !named && !model.readOnly ? null : (
      <div
        data-canvas-inspector-top=""
        className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
          {named ? (
            <>
              {Icon ? (
                <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              ) : null}
              <span className="min-w-0 truncate text-foreground">{name}</span>
              {kind?.tag ? (
                <span className="shrink-0 text-muted-foreground/72">{kind.tag}</span>
              ) : null}
            </>
          ) : null}
        </div>
        {model.readOnly ? (
          <span className="shrink-0 text-xs text-muted-foreground">{gt`Read only`}</span>
        ) : null}
      </div>
    );
  if (tab === "prototype")
    return (
      <div
        {...inspectorRoot}
        role="region"
        aria-label={gt`Inspector`}
        className={cn("flex min-h-0 flex-col text-foreground", className)}
      >
        <CanvasInspectorTabs />
        {topRow}
        <ScrollArea className="min-h-0 flex-1" scrollFade>
          <PrototypeSection />
        </ScrollArea>
      </div>
    );
  if (model.targets.length === 0)
    return (
      <div
        {...inspectorRoot}
        role="region"
        aria-label={gt`Inspector`}
        className={cn("flex min-h-0 flex-col text-foreground", className)}
      >
        <CanvasInspectorTabs />
        {topRow}
        <ScrollArea className="min-h-0 flex-1" scrollFade>
          <div className="flex flex-col pb-3">
            <PageSection />
            <TokensSection />
          </div>
        </ScrollArea>
      </div>
    );
  // Remount per selection so expanded rows and drafts never leak to the next selection.
  const selection = model.targets.map((target) => selectionKey(target.item)).join(",");
  return (
    <div
      {...inspectorRoot}
      role="region"
      aria-label={gt`Inspector`}
      className={cn("flex min-h-0 flex-col text-foreground", className)}
    >
      <CanvasInspectorTabs />
      {topRow}
      <ScrollArea className="min-h-0 flex-1" scrollFade>
        <div key={selection} className="flex flex-col pb-3">
          <BreakpointOverridesSection model={model} />
          <CanvasComponentSection model={model} />
          <LayoutSection model={model} />
          <BreakpointsSection model={model} />
          <LayoutGridSection model={model} />
          <FrameTokensSection model={model} />
          <RadiusSection model={model} />
          <BlendingSection model={model} />
          <ShaderSection model={model} />
          {/* An SVG layer's shapes' paint first, then its box's own (Background, Outline…). */}
          <PathSections model={model} />
          <FillSection model={model} />
          <SvgSection model={model} />
          <TextSection model={model} />
          <UnderlineSection model={model} />
          <OutlineSection model={model} />
          <TextStrokeSection model={model} />
          <BorderSection model={model} />
          <ShadowSection model={model} />
          <InnerShadowSection model={model} />
          <FiltersSection model={model} />
          <OtherStylesSection model={model} />
          <SelectionColorsSection model={model} />
          <ExportSection model={model} />
          <LivePageSection model={model} />
          <CanvasHandoffSection model={model} />
        </div>
      </ScrollArea>
    </div>
  );
}
