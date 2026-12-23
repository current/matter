import { useGT } from "gt-react";
import * as Schema from "effect/Schema";

import { isFontFamilyAvailable } from "../../appearanceFonts";
import { isMacPlatform } from "../../lib/utils";
import {
  applyMatterUiFont,
  DEFAULT_MATTER_UI_FONT,
  loadMatterUiFont,
  MATTER_UI_FONTS,
  MatterUiFont,
  matterUiFontDefinition,
  matterUiFontLocalFamilies,
  type MatterUiFontDefinition,
  SYSTEM_STAND_IN,
  useMatterUiFont,
} from "../../matterUiFont";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";

const isMatterUiFont = Schema.is(MatterUiFont);

const installedCache = new Map<string, boolean>();
function isInstalled(family: string): boolean {
  let installed = installedCache.get(family);
  if (installed === undefined) {
    installed = isFontFamilyAvailable(family);
    installedCache.set(family, installed);
  }
  return installed;
}

/** Settings → Appearance: the interface typeface, saved on this device. */
export function MatterUiFontSetting({
  id,
  title,
  onReset,
}: {
  readonly id: string;
  readonly title: string;
  readonly onReset?: () => void;
}) {
  const gt = useGT();
  const [font, setFont] = useMatterUiFont();
  const nameOf = (definition: MatterUiFontDefinition) =>
    definition.id === "system" ? gt`System` : definition.name;
  const pick = (value: MatterUiFont) => {
    // Apply here too, so the pick never depends on the entry hook having subscribed.
    applyMatterUiFont(document.documentElement, value);
    setFont(value);
  };
  // SF Pro Text ships with Macs, so elsewhere it shows only while it is the saved pick.
  const isMac = isMacPlatform(navigator.platform);
  const visibleFonts = isMac
    ? MATTER_UI_FONTS
    : MATTER_UI_FONTS.filter(
        (definition) => definition.id !== "sf-pro-text" || font === "sf-pro-text",
      );

  return (
    <SettingsRow
      id={id}
      title={title}
      devicePreference
      resetAction={
        font !== DEFAULT_MATTER_UI_FONT ? (
          <SettingResetButton
            ariaLabel={gt`Reset interface font to default`}
            onClick={() => {
              pick(DEFAULT_MATTER_UI_FONT);
              onReset?.();
            }}
          />
        ) : null
      }
      control={
        <div className="w-full sm:w-44">
          <Select
            value={font}
            onOpenChange={(open) => {
              // Each bundled face is its own chunk, fetched so the list can show it.
              if (open)
                for (const definition of MATTER_UI_FONTS) void loadMatterUiFont(definition.id);
            }}
            onValueChange={(value) => {
              if (isMatterUiFont(value)) pick(value);
            }}
          >
            <SelectTrigger size="sm" className="w-full min-w-0" aria-label={title}>
              <SelectValue>{nameOf(matterUiFontDefinition(font))}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {visibleFonts.map((definition) => (
                <MatterUiFontItem
                  key={definition.id}
                  definition={definition}
                  name={nameOf(definition)}
                />
              ))}
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}

function MatterUiFontItem({
  definition,
  name,
}: {
  readonly definition: MatterUiFontDefinition;
  readonly name: string;
}) {
  const gt = useGT();
  const installed = matterUiFontLocalFamilies(definition).some(isInstalled);
  // Without the licensed face this pick renders exactly like the default, so it can't be picked.
  const unavailable = definition.standIn === SYSTEM_STAND_IN && !installed;
  const note =
    definition.standIn === undefined || installed
      ? null
      : unavailable
        ? gt`Not installed`
        : gt`${{ font: definition.standIn }} stand-in`;
  return (
    <SelectItem
      value={definition.id}
      disabled={unavailable}
      data-matter-ui-font-option={definition.id}
    >
      <span className="flex w-full items-baseline justify-between gap-4">
        <span style={{ fontFamily: definition.stack }}>{name}</span>
        {note ? <span className="text-2xs text-muted-foreground">{note}</span> : null}
      </span>
    </SelectItem>
  );
}
