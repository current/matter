import type { CanvasFrameLayoutPatch } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type {
  DesignFrame,
  DesignFrameBreakpoint,
  DesignLayer,
} from "@t3tools/contracts/matterDesign/designCanvas";
import {
  designBreakpointStyleAttribute,
  designBreakpointWidthOfAttribute,
  designBreakpointsProblem,
  sortDesignBreakpoints,
} from "@t3tools/shared/matterDesign/designCanvasBreakpoints";

/** "768px (Tablet), 390px (Phone)", or "none" for a frame without breakpoints. */
export const describeDesignBreakpoints = (breakpoints: readonly DesignFrameBreakpoint[] = []) =>
  breakpoints.length === 0
    ? "none"
    : breakpoints.map((breakpoint) => `${breakpoint.width}px (${breakpoint.name})`).join(", ");

/** The frame's breakpoint at `width`, or a refusal naming the ones it has. */
export function requireDesignBreakpoint(
  breakpoints: readonly DesignFrameBreakpoint[] | undefined,
  width: number,
): DesignFrameBreakpoint {
  const found = breakpoints?.find((breakpoint) => breakpoint.width === width);
  if (found) return found;
  throw new Error(
    `This frame has no ${width}px breakpoint; its breakpoints: ${describeDesignBreakpoints(breakpoints)}. Add one with design_update_layout's breakpoints first.`,
  );
}

/** Refuses breakpoints a frame this wide cannot hold. */
export function assertDesignBreakpoints(
  width: number,
  breakpoints: readonly Pick<DesignFrameBreakpoint, "name" | "width">[] | undefined,
): void {
  const problem = designBreakpointsProblem(width, breakpoints ?? []);
  if (problem) throw new Error(problem);
}

/** The frame without its `breakpoints` key, or with these (widest first) when there are some. */
export function withDesignBreakpoints(
  frame: DesignFrame,
  breakpoints: readonly DesignFrameBreakpoint[],
): DesignFrame {
  const { breakpoints: _previous, ...rest } = frame;
  return breakpoints.length === 0
    ? rest
    : { ...rest, breakpoints: sortDesignBreakpoints(breakpoints) };
}

/**
 * Applies a layout patch's breakpoint list: entries with `previousWidth` move that breakpoint
 * (its root style, and every layer's override attribute), breakpoints left out lose their
 * overrides. Overrides at widths that were never breakpoints are left as they are.
 */
export function patchDesignBreakpoints(
  frame: DesignFrame,
  patch: NonNullable<CanvasFrameLayoutPatch["breakpoints"]> | null,
  width: number,
): DesignFrame {
  const previous = frame.breakpoints ?? [];
  const claimed = new Set<number>();
  const moves = new Map<number, number>();
  const next = (patch ?? []).map((entry): DesignFrameBreakpoint => {
    const from = entry.previousWidth ?? entry.width;
    const source = previous.find((breakpoint) => breakpoint.width === from);
    if (entry.previousWidth !== undefined && !source)
      throw new Error(
        `No ${entry.previousWidth}px breakpoint to move; this frame's breakpoints: ${describeDesignBreakpoints(previous)}.`,
      );
    if (source) {
      if (claimed.has(source.width))
        throw new Error(`Two entries take the ${source.width}px breakpoint.`);
      claimed.add(source.width);
      moves.set(source.width, entry.width);
    }
    return {
      name: entry.name,
      width: entry.width,
      ...(source?.style ? { style: source.style } : {}),
      // A height measured at another width no longer holds; the next fit measures it again.
      ...(source?.height !== undefined && source.width === entry.width
        ? { height: source.height }
        : {}),
    };
  });
  assertDesignBreakpoints(width, next);
  const known = new Set(previous.map((breakpoint) => breakpoint.width));
  const unchanged = previous.every(
    (breakpoint) => moves.get(breakpoint.width) === breakpoint.width,
  );
  const nodes = unchanged
    ? frame.layers.nodes
    : frame.layers.nodes.map((node) => moveOverrides(node, known, moves));
  return withDesignBreakpoints(
    nodes === frame.layers.nodes ? frame : { ...frame, layers: { ...frame.layers, nodes } },
    next,
  );
}

/** One layer's overrides at the old breakpoint widths moved to their new widths (or dropped). */
function moveOverrides(
  node: DesignLayer,
  known: ReadonlySet<number>,
  moves: ReadonlyMap<number, number>,
): DesignLayer {
  if (node.type !== "element") return node;
  const entries = Object.entries(node.attributes);
  if (!entries.some(([name]) => known.has(designBreakpointWidthOfAttribute(name) ?? -1)))
    return node;
  const kept: Record<string, string> = {};
  const moved: Record<string, string> = {};
  for (const [name, value] of entries) {
    const at = designBreakpointWidthOfAttribute(name);
    if (at === null || !known.has(at)) kept[name] = value;
    else {
      const to = moves.get(at);
      if (to !== undefined) moved[designBreakpointStyleAttribute(to)] = value;
    }
  }
  // A moved breakpoint's override replaces a stray one already at its new width.
  return { ...node, attributes: { ...kept, ...moved } };
}
