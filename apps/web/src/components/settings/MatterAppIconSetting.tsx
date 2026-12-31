import type { DesktopBridge, DesktopDockIcon } from "@t3tools/contracts/ipc";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import dark from "../../../../../assets/matter/dark-192.png";
import darkQuartz from "../../../../../assets/matter/dark-quartz-192.png";
import lightInk from "../../../../../assets/matter/light-ink-192.png";
import light from "../../../../../assets/matter/light-192.png";
import { showMatterAppIcon } from "../../lib/matterAppIcon";
import { cn } from "../../lib/utils";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export const DEFAULT_MATTER_APP_ICON: DesktopDockIcon = "dark";

const previews = { dark, "dark-quartz": darkQuartz, light, "light-ink": lightInk };

export function MatterAppIconSetting({
  dockIcon,
}: {
  dockIcon: NonNullable<DesktopBridge["dockIcon"]>;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const setting = searchableSetting("matter-app-icon");
  const [selected, setSelected] = useState<DesktopDockIcon | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sync with macOS user defaults each time Appearance opens.
  useEffect(() => {
    let active = true;
    void dockIcon().then(
      (icon) => {
        if (active) setSelected(icon);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [dockIcon]);

  const choose = (icon: DesktopDockIcon) => {
    if (busy || icon === selected) return;
    setBusy(true);
    setFailed(false);
    void dockIcon(icon)
      .then(
        (chosen) => {
          setSelected(chosen);
          showMatterAppIcon(chosen);
        },
        () => setFailed(true),
      )
      .finally(() => setBusy(false));
  };

  const quartz = gt`Sunlit Quartz`;
  const groups = [
    {
      name: gt`Dark`,
      icons: [
        ["dark", gt`Luminous Pearl`],
        ["dark-quartz", quartz],
      ],
    },
    {
      name: gt`Light`,
      icons: [
        ["light", quartz],
        ["light-ink", gt`Pure Jet Ink`],
      ],
    },
  ] as const;
  return (
    <SettingsRow
      {...setting}
      devicePreference
      description={gt`Choose the icon shown in the Dock while Matter is running.`}
      resetAction={
        selected !== null && selected !== DEFAULT_MATTER_APP_ICON ? (
          <SettingResetButton
            ariaLabel={gt`Reset app icon to default`}
            onClick={() => choose(DEFAULT_MATTER_APP_ICON)}
          />
        ) : null
      }
      status={
        failed ? (
          <span role="alert" className="text-destructive">{gt`Couldn’t change the app icon.`}</span>
        ) : null
      }
    >
      <div className="mt-3 grid gap-4 @min-[26rem]/settings-row:grid-cols-2">
        {groups.map(({ name, icons }) => (
          <div key={name} role="group" aria-label={name} className="min-w-0">
            <div className="mb-1 text-center text-xs font-medium">{name}</div>
            <div className="grid grid-cols-2 gap-1">
              {icons.map(([icon, label]) => (
                <button
                  type="button"
                  key={icon}
                  aria-pressed={selected === icon}
                  disabled={busy || (selected === null && !failed)}
                  className="flex min-w-0 flex-col items-center gap-2 rounded-lg px-1 py-2 text-xs text-balance text-muted-foreground hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:text-foreground"
                  onClick={() => choose(icon)}
                >
                  <img
                    src={previews[icon]}
                    alt=""
                    draggable={false}
                    className={cn(
                      "size-10 rounded-xl shadow-sm",
                      selected === icon
                        ? "ring-2 ring-primary ring-offset-2 ring-offset-background"
                        : "ring-1 ring-foreground/10",
                    )}
                  />
                  {label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SettingsRow>
  );
}
