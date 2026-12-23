import type { KeybindingRule } from "@t3tools/contracts";

// Not mod+alt+a: upstream gives it to theme.select, and existing keybindings files keep that rule.
// Linux GTK/IBus reserves Ctrl+Shift+U for Unicode input, so non-Mac defaults to Ctrl+Alt+U.
export const MATTER_DEFAULT_KEYBINDINGS: ReadonlyArray<KeybindingRule> = [
  { key: "mod+shift+u", command: "thread.nextAttention", when: "isMac" },
  { key: "mod+alt+u", command: "thread.nextAttention", when: "!isMac" },
];
