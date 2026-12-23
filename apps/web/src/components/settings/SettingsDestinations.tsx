import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useTheme } from "../../hooks/useTheme";
import {
  NATIVE_SECTION_ICONS,
  NATIVE_SECTION_SUBTITLES,
} from "../matter/nativeMac/nativeSettingsCopy";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsGroup } from "./SettingsGroup";
import { SETTINGS_NAV_LABELS, type SettingsPath } from "./settingsSearch";
import {
  useHasMcpGatewayEnvironment,
  useHasSecretProvidersEnvironment,
} from "./useAvailableSettingsSearchItems";

/** The pages a section opens, as one group of rows. Pages this setup doesn't have are left out. */
export function SettingsDestinations({
  pages,
  described = false,
}: {
  readonly pages: ReadonlyArray<SettingsPath>;
  readonly described?: boolean;
}) {
  const m = useMessages();
  const hasSecrets = useHasSecretProvidersEnvironment();
  const hasMcpServers = useHasMcpGatewayEnvironment();
  return (
    <SettingsGroup>
      {pages
        .filter(
          (to) =>
            (to !== "/settings/secrets" || hasSecrets) &&
            (to !== "/settings/tools" || hasMcpServers),
        )
        .map((to) => (
          <SettingsDestination
            key={to}
            to={to}
            {...(described ? { description: m(NATIVE_SECTION_SUBTITLES[to]) } : {})}
          />
        ))}
    </SettingsGroup>
  );
}

export function SettingsDestination({
  to,
  label,
  description,
}: {
  to: SettingsPath;
  label?: string;
  description?: string;
}) {
  const m = useMessages();
  const Icon = NATIVE_SECTION_ICONS[to];
  return (
    <Link
      to={to}
      data-settings-destination=""
      className="flex min-h-14 items-center gap-3 px-4 py-2 text-base first:rounded-t-2xl last:rounded-b-2xl hover:bg-foreground/4 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span
        data-settings-destination-icon=""
        className="grid size-8 shrink-0 place-items-center rounded-lg bg-foreground/5 text-foreground/65"
      >
        <Icon className="size-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{label ?? m(SETTINGS_NAV_LABELS[to])}</span>
        {description ? <span className="text-xs text-muted-foreground">{description}</span> : null}
      </span>
      <ChevronRightIcon aria-hidden className="size-5 text-muted-foreground" />
    </Link>
  );
}

export function SettingsModePicker() {
  const gt = useGT();
  const { appearanceMode, setAppearanceMode } = useTheme();
  return (
    <div
      data-settings-mode-picker=""
      className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5"
    >
      <span className="text-sm font-medium text-foreground">{gt`Color scheme`}</span>
      <div className="flex min-w-0 flex-wrap gap-3.5" role="group" aria-label={gt`Appearance mode`}>
        {(["light", "dark", "system"] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            data-mode-preview={mode}
            aria-label={
              mode === "system"
                ? gt`Follow the system appearance`
                : mode === "light"
                  ? gt`Use light mode`
                  : gt`Use dark mode`
            }
            className="flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-lg text-xs text-muted-foreground aria-pressed:font-medium aria-pressed:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            aria-pressed={appearanceMode === mode}
            onClick={() => {
              if (!setAppearanceMode(mode))
                toastManager.add(
                  stackedThreadToast({
                    type: "error",
                    title: gt`Couldn’t save theme selection`,
                    description: gt`Try again.`,
                  }),
                );
            }}
          >
            <span
              aria-hidden
              className="relative block aspect-[1.6] w-[68px] max-w-full overflow-hidden rounded-lg ring-1 ring-inset ring-black/10 dark:ring-white/14"
            >
              {["light", "dark"].map((half) => (
                <span key={half} data-mode-half={half} className="absolute inset-0">
                  <span className="absolute inset-1 flex overflow-hidden rounded-sm border border-white/20">
                    <span className="flex w-[30%] flex-col gap-1 bg-white/20 p-1">
                      <span data-preview-lights="" className="size-1 rounded-full" />
                      <span className="h-1 rounded bg-current opacity-35" />
                      <span className="h-1 rounded bg-current opacity-20" />
                      <span className="h-1 rounded bg-current opacity-20" />
                    </span>
                    <span className="flex flex-1 flex-col gap-1 p-1.5">
                      <span className="h-1.5 w-2/3 self-end rounded-full bg-info" />
                      <span className="h-1 w-3/4 rounded bg-current opacity-30" />
                      <span className="h-1 w-1/2 rounded bg-current opacity-20" />
                      <span className="mt-auto h-2 rounded-full bg-current opacity-15" />
                    </span>
                  </span>
                </span>
              ))}
            </span>
            {mode === "system" ? gt`System` : mode === "light" ? gt`Light` : gt`Dark`}
          </button>
        ))}
      </div>
    </div>
  );
}
