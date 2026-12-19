import { EVENT_CODE_SHORTCUT_KEYS } from "@t3tools/shared/keybindingMatching";

export function voiceAccelerator(
  event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
) {
  const { code } = event;
  const key = /^Key[A-Z]$/.test(code)
    ? code.slice(3)
    : /^Arrow(Up|Down|Left|Right)$/.test(code)
      ? code.slice(5)
      : /^(Space|Enter|Backspace|Delete|Home|End|PageUp|PageDown|F[1-9]|F1\d|F2[0-4])$/.test(code)
        ? code
        : Object.hasOwn(EVENT_CODE_SHORTCUT_KEYS, code)
          ? EVENT_CODE_SHORTCUT_KEYS[code]
          : null;
  if (!key || !(event.metaKey || event.ctrlKey || event.altKey)) return null;
  return [
    event.metaKey && "Command",
    event.ctrlKey && "Control",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
    key,
  ]
    .filter(Boolean)
    .join("+");
}

const glyphs: Readonly<Record<string, string>> = {
  Command: "⌘",
  Control: "⌃",
  Alt: "⌥",
  Shift: "⇧",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
  Enter: "↩",
  Backspace: "⌫",
  Delete: "⌦",
};

export function voiceShortcutLabel(accelerator: string) {
  return accelerator
    .split("+")
    .map((key) => glyphs[key] ?? key)
    .join("");
}
