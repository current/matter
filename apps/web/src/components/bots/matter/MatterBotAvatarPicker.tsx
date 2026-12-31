import { useRenderedAppearance } from "../../../hooks/useTheme";
/* oxlint-disable shadcn/no-unknown-classes -- the `mbp-*` classes come from the fork stylesheet matter/bots.css, which loads outside Tailwind. */
import {
  avatarPalette,
  MATTER_BOT_AVATAR_COLORS,
  MATTER_BOT_AVATAR_SHAPE_KEYS,
  matterBotAvatarShapeKey,
  type MatterBotAvatarColor,
  type MatterBotAvatarShapeKey,
} from "@t3tools/client-runtime/matter/bot-avatar";
import type { MatterBotAvatar as MatterBotAvatarValue } from "@t3tools/contracts/matterNativeBots";
import { msg, useGT, useMessages, type Msg } from "gt-react";

import { ColorSwatch } from "../../settings/MatterAppearanceControls";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { MatterBotAvatar } from "./MatterBotAvatar";

type Mascot = Extract<MatterBotAvatarValue, { kind: "mascot" }>;

const SHAPE_LABELS: Record<MatterBotAvatarShapeKey, string | Msg> = {
  bean: msg({ context: "bot avatar shape" })`Bean`,
  egg: msg({ context: "bot avatar shape" })`Egg`,
  capsule: msg({ context: "bot avatar shape" })`Capsule`,
  cylinder: msg({ context: "bot avatar shape" })`Cylinder`,
  gem: msg({ context: "bot avatar shape" })`Gem`,
  crystal: msg({ context: "bot avatar shape" })`Crystal`,
  shield: msg({ context: "bot avatar shape" })`Shield`,
  dome: msg({ context: "bot avatar shape" })`Dome`,
  arch: msg({ context: "bot avatar shape" })`Arch`,
  leaf: msg({ context: "bot avatar shape" })`Leaf`,
  square: msg({ context: "bot avatar shape" })`Square`,
  sparkle: msg({ context: "bot avatar shape" })`Sparkle`,
  clover: msg({ context: "bot avatar shape" })`Clover`,
  flower: msg({ context: "bot avatar shape" })`Flower`,
  heart: msg({ context: "bot avatar shape" })`Heart`,
  house: msg({ context: "bot avatar shape" })`House`,
  star: msg({ context: "bot avatar shape" })`Star`,
  pumpkin: msg({ context: "bot avatar shape" })`Pumpkin`,
  turkey: msg({ context: "bot avatar shape" })`Turkey`,
  snowflake: msg({ context: "bot avatar shape" })`Snowflake`,
  hex: msg({ context: "bot avatar shape" })`Hexagon`,
  wedge: msg({ context: "bot avatar shape" })`Wedge`,
  squircle: msg({ context: "bot avatar shape" })`Rounded square`,
  tablet: msg({ context: "bot avatar shape" })`Tablet`,
  pebble: msg({ context: "bot avatar shape" })`Pebble`,
  blob: msg({ context: "bot avatar shape" })`Round`,
  teardrop: msg({ context: "bot avatar shape" })`Teardrop`,
  cloud: msg({ context: "bot avatar shape" })`Cloud`,
};

const COLOR_LABELS: Record<MatterBotAvatarColor, string | Msg> = {
  black: msg({ context: "bot avatar color" })`Black`,
  white: msg({ context: "bot avatar color" })`White`,
  violet: msg({ context: "bot avatar color" })`Violet`,
  green: msg({ context: "bot avatar color" })`Emerald`,
  orange: msg({ context: "bot avatar color" })`Orange`,
  cyan: msg({ context: "bot avatar color" })`Cyan`,
  blue: msg({ context: "bot avatar color" })`Blue`,
  yellow: msg({ context: "bot avatar color" })`Amber`,
  brown: msg({ context: "bot avatar color" })`Bronze`,
  red: msg({ context: "bot avatar color" })`Red`,
  magenta: msg({ context: "bot avatar color" })`Pink`,
  gray: msg({ context: "bot avatar color" })`Silver`,
};

/** Shape and colour, with the face itself as a live preview: it hops on every pick. */
export function MatterBotAvatarPicker({
  value,
  identity,
  onChange,
}: {
  value: Mascot;
  identity: string;
  onChange: (value: Mascot) => void;
}) {
  const gt = useGT();
  const dark = useRenderedAppearance() === "dark";
  const m = useMessages();
  return (
    <div className="flex items-center gap-4" data-matter-bot-avatar-picker="">
      <div className="grid size-20 shrink-0 place-items-center rounded-2xl bg-muted/40">
        <MatterBotAvatar avatar={value} identity={identity} size={52} />
      </div>
      <div className="flex min-w-0 flex-col gap-2.5">
        <div role="radiogroup" aria-label={gt`Shape`} className="flex flex-wrap gap-1">
          {MATTER_BOT_AVATAR_SHAPE_KEYS.map((key, shape) => {
            const selected = matterBotAvatarShapeKey(value.shape) === key;
            const label = m(SHAPE_LABELS[key]);
            return (
              <Tooltip key={key}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={label}
                      data-selected={selected ? "" : undefined}
                      className="mbp-shape grid size-7 place-items-center rounded-lg outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      onClick={() => onChange({ ...value, shape })}
                    >
                      <MatterBotAvatar
                        avatar={{ ...value, shape }}
                        identity={identity}
                        size={20}
                        still
                      />
                    </button>
                  }
                />
                <TooltipPopup>{label}</TooltipPopup>
              </Tooltip>
            );
          })}
        </div>
        <div role="group" aria-label={gt`Color`} className="flex flex-wrap gap-2 px-0.5">
          {MATTER_BOT_AVATAR_COLORS.map((color) => (
            <ColorSwatch
              key={color.id}
              label={m(COLOR_LABELS[color.id])}
              color={avatarPalette(color.id, dark).ink}
              selected={(value.color === "white" ? "black" : value.color) === color.id}
              className="size-5"
              style={{ background: avatarPalette(color.id, dark).gradient }}
              onSelect={() => onChange({ ...value, color: color.id })}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
