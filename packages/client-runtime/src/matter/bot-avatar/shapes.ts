import type { MatterBotAvatar } from "@t3tools/contracts/matterNativeBots";
import { COLORS } from "./colors.ts";
import {
  createBotSim,
  renderFrame,
  shapeToBody,
  makeAppearance,
  type SvgNode,
} from "./bot-engine.js";
// The first eight positions are persisted by pre-engine clients.
export const MATTER_BOT_AVATAR_SHAPE_KEYS = [
  "hex",
  "wedge",
  "squircle",
  "tablet",
  "pebble",
  "blob",
  "teardrop",
  "cloud",
  "bean",
  "egg",
  "capsule",
  "cylinder",
  "gem",
  "crystal",
  "shield",
  "dome",
  "arch",
  "leaf",
  "square",
  "sparkle",
  "clover",
  "flower",
  "heart",
  "house",
  "star",
  "pumpkin",
  "turkey",
  "snowflake",
] as const;
export type MatterBotAvatarShapeKey = (typeof MATTER_BOT_AVATAR_SHAPE_KEYS)[number];
export function matterBotAvatarShapeKey(shape: number) {
  return MATTER_BOT_AVATAR_SHAPE_KEYS[shape] ?? "hex";
}
export function avatarHash(id: string) {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return hash >>> 0;
}
export function defaultMatterBotAvatar(id: string): Extract<MatterBotAvatar, { kind: "mascot" }> {
  const hash = avatarHash(id);
  return {
    kind: "mascot" as const,
    shape: hash % 25,
    color: COLORS[1 + (Math.floor(hash / 25) % (COLORS.length - 1))]!.id,
  };
}
export function computeGroupSlots(count: number, frame: number) {
  if (count <= 1) return [{ x: 0, y: 0, size: frame }];
  if (count === 2) {
    const s = (frame * 2) / 3;
    const d = frame - s;
    return [
      { x: 0, y: 0, size: s },
      { x: d, y: d, size: s },
    ];
  }
  const s = (frame * 5) / 9;
  const d = frame - s;
  if (count === 3) {
    return [
      { x: d / 2, y: 0, size: s },
      { x: 0, y: d, size: s },
      { x: d, y: d, size: s },
    ];
  }
  return [
    { x: 0, y: 0, size: s },
    { x: d, y: 0, size: s },
    { x: 0, y: d, size: s },
    { x: d, y: d, size: s },
  ];
}

export const MATTER_BOT_AVATAR_VIEWBOX = "-15 -15 259 259";
export const MATTER_BOT_AVATAR_VIEWBOX_SIZE = 259;
export function avatarTree(shape: number, ink: string, size: number, id: string) {
  const sim = createBotSim({ body: shapeToBody(matterBotAvatarShapeKey(shape)) });
  return renderFrame(sim.frame(), makeAppearance(ink), size, id);
}
function firstPath(node: SvgNode): string {
  if (node.tag === "path") return String(node.attrs.d);
  for (const child of node.children) {
    const path = firstPath(child);
    if (path) return path;
  }
  return "";
}
const outlines = new Map<number, string>();
export function matterBotAvatarShapePath(shape: number) {
  const cached = outlines.get(shape);
  if (cached) return cached;
  const sphere = matterBotAvatarShapeKey(shape) === "blob";
  const path =
    firstPath(avatarTree(shape, "black", sphere ? 228 : 274, "outline")).split("Z")[0] + "Z";
  outlines.set(shape, path);
  return path;
}
