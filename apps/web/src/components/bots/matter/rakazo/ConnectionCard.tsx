// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import type { ReactNode } from "react";
import { matterBotMcpPreset } from "@t3tools/contracts/matterBotMcpPresets";
import { faviconUrlForOrigin } from "@t3tools/shared/favicon";
import { RemoteImage } from "../cards/botResultParts";

export function AppLogo({ name }: { name: string }) {
  const preset = matterBotMcpPreset(name);
  const icon = faviconUrlForOrigin(preset?.url);
  return (
    <span
      aria-hidden
      className="size-9 shrink-0 overflow-hidden rounded-xl text-base font-semibold uppercase"
    >
      <RemoteImage src={icon ?? undefined} ratio="1" fallback={Array.from(name.trim())[0]} />
    </span>
  );
}

export function ConnectionCard({
  name,
  title,
  subtitle,
  action,
}: {
  name?: string;
  title: string;
  subtitle: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3.5">
      {name ? <AppLogo name={name} /> : null}
      <span className="min-w-32 flex-1">
        <span className="block text-base font-medium wrap-anywhere text-foreground" dir="auto">
          {title}
        </span>
        <span className="block text-sm wrap-anywhere text-muted-foreground" dir="auto">
          {subtitle}
        </span>
      </span>
      {action}
    </div>
  );
}
