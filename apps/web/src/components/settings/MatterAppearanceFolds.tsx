import { ChevronRightIcon, SlidersHorizontalIcon } from "lucide-react";
import { useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { SettingsGroup } from "./SettingsGroup";
import { useSettingsSearchTargetId } from "./settingsLayout";
import { SETTINGS_SEARCH_ITEMS, type SettingsSearchItem } from "./settingsSearch";

const TRIGGER_CLASS =
  "group flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const CHEVRON_CLASS =
  "size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none";

/** Open once a search result inside is the target, before its row mounts. */
function useSearchOpenedFold(holdsTarget: (targetId: string) => boolean) {
  const [open, setOpen] = useState(false);
  const targetId = useSettingsSearchTargetId();
  const [seenTargetId, setSeenTargetId] = useState<string | null>(null);
  if (seenTargetId !== targetId) {
    setSeenTargetId(targetId);
    if (targetId !== null && holdsTarget(targetId)) setOpen(true);
  }
  return [open, setOpen] as const;
}

/** The theme in use on one row, with the library folded under it. */
export function MatterThemeFold({
  title,
  current,
  children,
}: {
  readonly title: string;
  readonly current: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useSearchOpenedFold((id) => id === "appearance" || id === "theme");
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className={TRIGGER_CLASS} data-matter-settings-fold="">
        <span className="min-w-0 flex-1">{title}</span>
        <span className="min-w-0 truncate font-normal text-muted-foreground">{current}</span>
        <ChevronRightIcon aria-hidden className={CHEVRON_CLASS} />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="border-t border-border/50 px-3 pt-2 pb-3">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

// Everything else on the page sits in the fold, so a new row is findable without a list to update.
const ALWAYS_VISIBLE: ReadonlySet<string> = new Set([
  "color-scheme",
  "appearance",
  "setting-appearance-contrast",
  "interface-font",
  "text-size",
  "matter-app-icon",
  "shell-material",
]);
const ADVANCED_TARGETS: ReadonlySet<string> = new Set(
  (SETTINGS_SEARCH_ITEMS as readonly SettingsSearchItem[])
    .filter((item) => item.to === "/settings/appearance")
    .map((item) => item.targetId ?? item.id)
    .filter((id) => !ALWAYS_VISIBLE.has(id)),
);

/** The closed end of Settings → Appearance, holding the sections most people never open. */
export function MatterAppearanceAdvanced({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  const [open, setOpen] = useSearchOpenedFold((id) => ADVANCED_TARGETS.has(id));
  return (
    <Collapsible open={open} onOpenChange={setOpen} data-matter-appearance-advanced="">
      <SettingsGroup>
        <CollapsibleTrigger className={TRIGGER_CLASS} data-matter-settings-fold="">
          <span
            aria-hidden
            data-settings-destination-icon=""
            className="grid size-8 shrink-0 place-items-center rounded-lg bg-foreground/5 text-foreground/65"
          >
            <SlidersHorizontalIcon className="size-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span>{gt`Advanced`}</span>
            <span className="text-xs font-normal text-muted-foreground">
              {gt`Window, fonts, composer, motion and chat details`}
            </span>
          </span>
          <ChevronRightIcon aria-hidden className={CHEVRON_CLASS} />
        </CollapsibleTrigger>
      </SettingsGroup>
      <CollapsiblePanel>
        <div className="flex flex-col gap-8 pt-8">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
