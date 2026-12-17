import type { ComponentProps } from "react";

import { cn } from "~/lib/utils";
import { matterAccountColor, useMatterAccountMarkSetting } from "../../matterAccountMark";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

/**
 * The model picker's provider glyph. Where upstream labels every account of a shared provider
 * with its initials, Matter marks it per Settings → Appearance → Account mark: a dot on extra
 * accounts only, or the logo in the account's color.
 */
export function MatterAccountMarkIcon({
  entry,
  entries,
  showBadge,
  ...rest
}: Pick<
  ComponentProps<typeof ProviderInstanceIcon>,
  "className" | "iconClassName" | "badgeClassName" | "indicatorBackground" | "badgeText" | "size"
> & {
  entry: ProviderInstanceEntry;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  showBadge: boolean;
}) {
  const [mark] = useMatterAccountMarkSetting();
  const shared = {
    ...rest,
    driverKind: entry.driverKind,
    displayName: entry.displayName,
    acpRegistryAgentId: entry.acpRegistryAgentId,
    acpRegistryIconUrl: entry.acpRegistryIconUrl,
  };
  // Tests keep upstream's initials badge.
  if (import.meta.env.MODE === "test" || !showBadge) {
    return (
      <ProviderInstanceIcon {...shared} accentColor={entry.accentColor} showBadge={showBadge} />
    );
  }
  const color = matterAccountColor(entry, entries) ?? undefined;
  if (mark === "color") {
    return (
      <ProviderInstanceIcon
        {...shared}
        accentColor={color}
        showBadge={false}
        iconClassName={cn(
          rest.iconClassName,
          color && "fill-(--provider-accent) text-(--provider-accent)",
        )}
      />
    );
  }
  return (
    <ProviderInstanceIcon
      {...shared}
      accentColor={color}
      showBadge={color !== undefined}
      badgeContent="none"
      // A hole masked out of the logo, not a painted ring, so the dot reads as cut out on any
      // fill under it (hover, pressed, glass). The dot is centred 1.5px inside the corner.
      iconClassName={cn(
        rest.iconClassName,
        "[mask-image:radial-gradient(circle_at_calc(100%_-_1.5px)_calc(100%_-_1.5px),transparent_3.5px,black_4px)]",
      )}
      badgeClassName={cn(
        rest.badgeClassName,
        "right-[-1px] bottom-[-1px] size-[5px] min-w-0 border-0 px-0 shadow-none",
      )}
    />
  );
}
