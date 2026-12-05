import { msg, useGT, useMessages, type Msg } from "gt-react";
import {
  BellIcon,
  FolderIcon,
  InboxIcon,
  MessageSquareIcon,
  SettingsIcon,
  TerminalIcon,
} from "lucide-react";
import { Fragment, createElement, type ReactNode } from "react";

import {
  DEFAULT_ICON_PACK,
  ICON_PACK_OPTIONS,
  iconPackSource,
  isIconPackId,
  preloadIconPacks,
  setIconPack,
  type IconPackId,
} from "../../../../../matter/icons/iconPack";
import { drawPackIcon, packIconSpecOf } from "../../../../../matter/icons/packIcon";
import { useMatterIconPack, useMatterIconPackState } from "../../matterIconPack";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";

const PACK_DESCRIPTIONS: Record<IconPackId, string | Msg> = {
  "sf-symbols-fill": msg({ context: "icon pack" })`Apple's filled system glyphs`,
  "solar-bold": msg({ context: "icon pack" })`Bold, soft shapes, as in Clonk`,
  "solar-duotone": msg({ context: "icon pack" })`Solar with a tinted second layer`,
  "phosphor-fill": msg({ context: "icon pack" })`Solid, rounded Phosphor shapes`,
  "heroicons-solid": msg({ context: "icon pack" })`Tailwind's solid set`,
  "remix-fill": msg({ context: "icon pack" })`Crisp, filled product glyphs`,
  "mingcute-fill": msg({ context: "icon pack" })`Plump, friendly solids`,
  "fluent-filled": msg({ context: "icon pack" })`Microsoft's filled system icons`,
  "ionicons-solid": msg({ context: "icon pack" })`Ionic's solid app icons`,
  "material-rounded-fill": msg({ context: "icon pack" })`Google's filled, rounded symbols`,
  "tabler-filled": msg({ context: "icon pack" })`Solid Tabler shapes, line arrows`,
  hugeicons: msg({ context: "icon pack" })`Synara's outlines, solid panel glyphs`,
  "lucide-orca": msg({ context: "icon pack" })`Thin 1.5 strokes, as in Orca`,
};

const PREVIEW_ICONS = {
  FolderIcon,
  InboxIcon,
  MessageSquareIcon,
  TerminalIcon,
  BellIcon,
  SettingsIcon,
};

/** Six real app icons drawn in `pack`, whatever pack the rest of the app shows. */
function IconPackPreview({ pack }: { pack: IconPackId }) {
  const { sources, failed } = useMatterIconPackState();
  const source = iconPackSource(pack);
  const ready = source === null || sources[source] !== undefined || failed[source] === true;
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground" aria-hidden>
      {Object.entries(PREVIEW_ICONS).map(([name, Icon]) => {
        const spec = packIconSpecOf(Icon);
        const props = { className: "size-3.5" };
        return (
          <Fragment key={name}>
            {spec ? (
              (drawPackIcon(
                { createElement },
                spec,
                ready ? pack : null,
                sources,
                props,
              ) as ReactNode)
            ) : (
              <Icon {...props} />
            )}
          </Fragment>
        );
      })}
    </span>
  );
}

/** Settings → Appearance row choosing the app's icon pack; saved on this device, applied live. */
export function MatterIconPackSetting() {
  const gt = useGT();
  const m = useMessages();
  const pack = useMatterIconPack();
  const current = ICON_PACK_OPTIONS.find((option) => option.id === pack);
  return (
    <SettingsRow
      id="matter-icon-pack"
      title={gt`Icon pack`}
      description={gt`Choose the icon set used across the app. Changes apply instantly.`}
      devicePreference
      resetAction={
        pack !== DEFAULT_ICON_PACK ? (
          <SettingResetButton
            ariaLabel={gt`Reset icon pack to default`}
            onClick={() => setIconPack(DEFAULT_ICON_PACK)}
          />
        ) : null
      }
      control={
        <div className="w-full sm:w-52">
          <Select
            value={pack}
            onValueChange={(value) => {
              if (isIconPackId(value)) setIconPack(value);
            }}
            onOpenChange={(open) => {
              if (open) preloadIconPacks();
            }}
          >
            <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Icon pack`}>
              <SelectValue>{current?.label}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {ICON_PACK_OPTIONS.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  <span className="flex w-full items-center justify-between gap-6">
                    <span className="flex min-w-0 flex-col">
                      <span>{option.label}</span>
                      <span className="text-muted-foreground text-xs">
                        {m(PACK_DESCRIPTIONS[option.id])}
                      </span>
                    </span>
                    <IconPackPreview pack={option.id} />
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}
