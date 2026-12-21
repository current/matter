import { MatterColors } from "../ui/tokens";

export const artifactIcons = {
  doc: { name: "doc.text.fill", tile: MatterColors.blue },
  html: { name: "globe", tile: MatterColors.orange },
  react: { name: "chevron.left.forwardslash.chevron.right", tile: MatterColors.indigo },
  ui: { name: "square.grid.2x2.fill", tile: MatterColors.green },
} as const;
