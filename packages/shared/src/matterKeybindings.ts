import type { KeybindingRule } from "@t3tools/contracts/keybindings";

// Not mod+alt+a: upstream gives it to theme.select, and existing keybindings files keep that rule.
export const MATTER_DEFAULT_KEYBINDINGS: ReadonlyArray<KeybindingRule> = [
  { key: "mod+shift+u", command: "thread.nextAttention" },
];
