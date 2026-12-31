import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ProjectIconColor } from "@t3tools/contracts/project";

import { resolveProjectIconSymbol } from "../../../../lib/projectIcon";

/** iOS's own colour for each project colour, so tiles follow dark mode and Increase Contrast. */
const PROJECT_TINT: Record<ProjectIconColor, string> = {
  gray: "systemGray",
  red: "systemRed",
  orange: "systemOrange",
  amber: "systemOrange",
  yellow: "systemYellow",
  lime: "systemGreen",
  green: "systemGreen",
  emerald: "systemMint",
  teal: "systemTeal",
  cyan: "systemCyan",
  sky: "systemCyan",
  blue: "systemBlue",
  indigo: "systemIndigo",
  violet: "systemPurple",
  purple: "systemPurple",
  fuchsia: "systemPink",
  pink: "systemPink",
  rose: "systemPink",
};
/** A project nobody gave a colour takes one of these by its title: never a status's or grey. */
const AUTO_TINTS = [
  "systemTeal",
  "systemBrown",
  "systemGreen",
  "systemIndigo",
  "systemPurple",
  "systemBlue",
];

export type TileProject = Pick<EnvironmentProject, "title" | "projectIcon">;

/** The UIKit system colour a project's symbol tile is filled with. */
export function projectTileTint(project: TileProject): string {
  const icon = project.projectIcon;
  if (icon?.kind === "lucide") return PROJECT_TINT[icon.color];
  let index = 0;
  for (const glyph of project.title.normalize("NFKC").trim().toLocaleLowerCase("en-US")) {
    index = (index * 31 + (glyph.codePointAt(0) ?? 0)) % AUTO_TINTS.length;
  }
  return AUTO_TINTS[index] ?? "systemTeal";
}

/** The SF Symbol drawn in white on a project's tile. */
export function projectTileSymbol(project: TileProject): string {
  const symbol = resolveProjectIconSymbol(project.projectIcon ?? null);
  if (!symbol) return "folder.fill";
  return typeof symbol.name === "string" ? symbol.name : symbol.name.ios;
}

/**
 * A chat's symbol tile as plain names, for surfaces outside React Native (widgets, Live
 * Activities): the project's symbol on its colour, a grey speech bubble without a project.
 */
export function projectTile(project: TileProject | undefined): {
  readonly symbol: string;
  readonly tint: string;
} {
  if (!project) return { symbol: "bubble.left.fill", tint: "systemGray" };
  return { symbol: projectTileSymbol(project), tint: projectTileTint(project) };
}
