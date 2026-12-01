import { Kbd } from "../../ui/kbd";

/** A canvas control's tooltip: its name, then its shortcut when it has one. */
export function ShortcutTooltip({
  label,
  shortcut,
}: {
  label: string;
  shortcut?: string | null | undefined;
}) {
  return (
    <span className="flex items-center gap-2">
      {label}
      {shortcut ? (
        <Kbd aria-label={shortcut} className="h-4 min-w-4">
          {shortcut}
        </Kbd>
      ) : null}
    </span>
  );
}
