import type { KeybindingCommand } from "@t3tools/contracts/keybindings";
import { msg } from "gt-react";

export const MATTER_COMMAND_LABELS: Partial<Record<KeybindingCommand, string>> = {
  "thread.nextAttention": msg("Thread: Next That Needs You"),
};
