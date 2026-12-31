import type { DesignFrame, DesignLayer } from "@t3tools/contracts/matterDesign/designCanvas";

/** A layer that goes to another frame when clicked in present mode: the target frame's ID. */
export const DESIGN_LINK_ATTRIBUTE = "data-link-to";
/** How the link animates: `<type> [direction] [duration]`, e.g. `slide left 300ms`. */
export const DESIGN_LINK_TRANSITION_ATTRIBUTE = "data-link-transition";

const DESIGN_LINK_TRANSITIONS = ["instant", "dissolve", "slide", "push"] as const;
export type DesignLinkTransitionType = (typeof DESIGN_LINK_TRANSITIONS)[number];
const DESIGN_LINK_DIRECTIONS = ["left", "right", "up", "down"] as const;
export type DesignLinkDirection = (typeof DESIGN_LINK_DIRECTIONS)[number];
export type DesignLinkTransition = {
  type: DesignLinkTransitionType;
  /** Where the new frame comes from: `left` slides it in from the right edge, moving left. */
  direction: DesignLinkDirection;
  durationMs: number;
};

const DESIGN_LINK_DEFAULT_TRANSITION: DesignLinkTransition = {
  type: "instant",
  direction: "left",
  durationMs: 300,
};
const MAX_DURATION_MS = 2000;

/** Reads a transition attribute; anything it does not understand falls back to the default. */
export function parseDesignLinkTransition(value: string | undefined): DesignLinkTransition {
  const result = { ...DESIGN_LINK_DEFAULT_TRANSITION };
  for (const word of (value ?? "").trim().toLowerCase().split(/\s+/)) {
    if ((DESIGN_LINK_TRANSITIONS as readonly string[]).includes(word))
      result.type = word as DesignLinkTransitionType;
    else if ((DESIGN_LINK_DIRECTIONS as readonly string[]).includes(word))
      result.direction = word as DesignLinkDirection;
    else {
      const duration = /^(\d{1,5})(?:ms)?$/.exec(word);
      if (duration) result.durationMs = Math.min(MAX_DURATION_MS, Number(duration[1]));
    }
  }
  return result;
}

/** The attribute value for a transition; the default is written as `instant`. */
export function formatDesignLinkTransition(transition: DesignLinkTransition): string {
  if (transition.type === "instant") return "instant";
  const parts: string[] = [transition.type];
  if (transition.type !== "dissolve") parts.push(transition.direction);
  parts.push(`${transition.durationMs}ms`);
  return parts.join(" ");
}

export type DesignFrameLink = {
  layerId: string;
  to: string;
  transition: DesignLinkTransition;
};

const linkOf = (node: DesignLayer): DesignFrameLink | null => {
  if (node.type !== "element") return null;
  const to = node.attributes[DESIGN_LINK_ATTRIBUTE]?.trim();
  if (!to) return null;
  return {
    layerId: node.id,
    to,
    transition: parseDesignLinkTransition(node.attributes[DESIGN_LINK_TRANSITION_ATTRIBUTE]),
  };
};

/** The links a frame's layers carry, in layer order (targets may be missing frames). */
export function designFrameLinks(frame: Pick<DesignFrame, "layers">): DesignFrameLink[] {
  return frame.layers.nodes.flatMap((node) => {
    const link = linkOf(node);
    return link ? [link] : [];
  });
}

/** The frame present mode opens on a page: its first flow start, else its first visible frame. */
export function designFlowStart(frames: readonly DesignFrame[]): DesignFrame | undefined {
  return (
    frames.find((frame) => frame.flowStart && !frame.hidden) ??
    frames.find((frame) => !frame.hidden)
  );
}
