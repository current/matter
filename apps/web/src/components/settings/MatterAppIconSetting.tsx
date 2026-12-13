import type { DesktopBridge, DesktopDockIcon } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import dark from "../../../../../assets/matter/dark-192.png";
import light from "../../../../../assets/matter/light-192.png";
import { cn } from "../../lib/utils";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const previews = { dark, light };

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
      .then(setSelected, () => setFailed(true))
      .finally(() => setBusy(false));
  };

  return (
    <SettingsRow
      {...setting}
      devicePreference
      description={gt`Choose the icon shown in the Dock while Matter is running.`}
      status={
        failed ? (
          <span role="alert" className="text-destructive">{gt`Couldn’t change the app icon.`}</span>
        ) : null
      }
      control={
        <div role="group" aria-label={setting.title} className="flex items-start gap-2">
          {(["dark", "light"] as const).map((icon) => (
            <button
              type="button"
              key={icon}
              aria-pressed={selected === icon}
              disabled={busy || (selected === null && !failed)}
              className="flex min-w-14 flex-col items-center gap-1 rounded-lg p-1 text-xs text-muted-foreground hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:text-foreground"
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
              {icon === "dark" ? gt`Dark` : gt`Light`}
            </button>
          ))}
        </div>
      }
    />
  );
}
