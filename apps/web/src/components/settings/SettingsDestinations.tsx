import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useTheme } from "../../hooks/useTheme";
import { NATIVE_SECTION_ICONS } from "../matter/nativeMac/nativeSettingsCopy";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SETTINGS_NAV_LABELS, type SettingsPath } from "./settingsSearch";

export function SettingsDestination({ to, label }: { to: SettingsPath; label?: string }) {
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
      <span className="min-w-0 flex-1">{label ?? m(SETTINGS_NAV_LABELS[to])}</span>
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
      className="flex flex-wrap items-start justify-between gap-4 px-4 py-4"
    >
      <span className="text-base">{gt`Color scheme`}</span>
      <div className="flex min-w-0 gap-4" role="group" aria-label={gt`Appearance mode`}>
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
            className="flex min-w-0 flex-col items-center gap-2 rounded-lg text-sm text-muted-foreground aria-pressed:font-medium aria-pressed:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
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
              className="relative block aspect-[1.7] w-24 max-w-full overflow-hidden rounded-lg"
            >
              {["light", "dark"].map((half) => (
                <span key={half} data-mode-half={half} className="absolute inset-0">
                  <span className="absolute inset-1 flex overflow-hidden rounded border border-white/20">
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
