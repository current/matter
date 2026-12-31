import {
  formatAsideModelLabel,
  formatAsideModelName,
  type AsideLaunchChoice,
  type AsideLaunchChoices,
  type AsideLaunchOptions,
} from "@t3tools/client-runtime/matter/aside";
import type { AsideEffort } from "@t3tools/contracts/matterAside";
import { msg, type Msg, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, SlidersHorizontalIcon } from "lucide-react";
import { Fragment } from "react";

import { ComposerControl, ComposerControlIcon } from "../chat/ComposerControl";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";

/** A radio group can't hold null, so Aside's own default has a stand-in id. */
const DEFAULT = "__aside_default__";

export const ASIDE_EFFORT_LABELS: Readonly<Record<AsideEffort, string | Msg>> = {
  off: msg({ context: "Aside reasoning effort" })`Off`,
  minimal: msg({ context: "Aside reasoning effort" })`Minimal`,
  low: msg({ context: "Aside reasoning effort" })`Low`,
  medium: msg({ context: "Aside reasoning effort" })`Medium`,
  high: msg({ context: "Aside reasoning effort" })`High`,
  xhigh: msg({ context: "Aside reasoning effort" })`Extra high`,
  max: msg({ context: "Aside reasoning effort" })`Max`,
  ultrabrowse: msg({ context: "Aside reasoning effort, its deepest browsing mode" })`Ultrabrowse`,
};

const PERMISSION_LABELS: Readonly<Record<string, string | Msg>> = {
  guard: msg({ context: "Aside permission mode: asks before touching other folders" })`Guard`,
  "full-access": msg({ context: "Aside permission mode" })`Full access`,
};

const SPEED_LABELS: Readonly<Record<string, string | Msg>> = {
  default: msg({ context: "Aside browsing speed" })`Standard`,
  fast: msg({ context: "Aside browsing speed" })`Fast`,
  ultrafast: msg({ context: "Aside browsing speed" })`Ultrafast`,
};

interface ControlProps {
  readonly options: AsideLaunchOptions;
  readonly choices: AsideLaunchChoices;
  readonly onChange: (next: AsideLaunchChoices) => void;
}

const useDefaultSuffix = () => {
  const gt = useGT();
  return (isDefault: boolean, label: string) => (isDefault ? gt`${{ label }} (default)` : label);
};

/**
 * Speed, profile and incognito, in one menu at the card's start. Permission sits in the tray and
 * model and effort beside Send. A section the server offers no choices for is left out, so the
 * chat starts on Aside's default for it.
 */
export function AsideLaunchOptionsMenu({ options, choices, onChange }: ControlProps) {
  const gt = useGT();
  const m = useMessages();
  const defaultSuffix = useDefaultSuffix();
  const knownLabel =
    (labels: Readonly<Record<string, string | Msg>>) => (choice: AsideLaunchChoice) => {
      const known = labels[choice.id];
      return choice.label ?? (known === undefined ? choice.id : m(known));
    };
  const sections = [
    { key: "speed", title: gt`Speed`, list: options.speeds, label: knownLabel(SPEED_LABELS) },
    {
      key: "profile",
      title: gt`Profile`,
      list: options.profiles,
      label: (choice: AsideLaunchChoice) => choice.label ?? choice.id,
    },
  ] as const;
  const shown = sections.filter((section) => section.list.length > 0);
  if (shown.length === 0 && !options.incognito) return null;
  const summary = [
    ...shown.flatMap((section) => {
      const picked = choices[section.key];
      if (picked === null || picked === options.defaults[section.key]) return [];
      const choice = section.list.find((entry) => entry.id === picked);
      return choice ? [section.label(choice)] : [];
    }),
    ...(choices.incognito ? [gt`Incognito`] : []),
  ].join(" · ");

  return (
    <Menu>
      <MenuTrigger
        render={
          <ComposerControl
            className="min-w-0"
            aria-label={summary === "" ? gt`Chat options` : gt`Chat options: ${{ summary }}`}
            data-aside-launch-menu=""
          />
        }
      >
        <ComposerControlIcon icon={SlidersHorizontalIcon} />
        {summary === "" ? null : (
          <span className="hidden min-w-0 truncate sm:inline" data-composer-control-label="">
            {summary}
          </span>
        )}
      </MenuTrigger>
      <MenuPopup align="start">
        {shown.map((section, index) => (
          <Fragment key={section.key}>
            {index > 0 ? <MenuSeparator /> : null}
            <MenuGroup>
              <MenuGroupLabel>{section.title}</MenuGroupLabel>
              <MenuRadioGroup
                value={choices[section.key] ?? options.defaults[section.key] ?? DEFAULT}
                onValueChange={(value) =>
                  onChange({ ...choices, [section.key]: value === DEFAULT ? null : String(value) })
                }
              >
                {options.defaults[section.key] === null ? (
                  <MenuRadioItem value={DEFAULT} closeOnClick>
                    {gt`Aside's default`}
                  </MenuRadioItem>
                ) : null}
                {section.list.map((choice) => (
                  <MenuRadioItem
                    key={choice.id}
                    value={choice.id}
                    disabled={!choice.available}
                    closeOnClick
                  >
                    {choice.available
                      ? defaultSuffix(
                          choice.id === options.defaults[section.key],
                          section.label(choice),
                        )
                      : gt`${{ label: section.label(choice) }} (not connected)`}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
          </Fragment>
        ))}
        {options.incognito ? (
          <>
            {shown.length > 0 ? <MenuSeparator /> : null}
            <MenuCheckboxItem
              variant="switch"
              checked={choices.incognito}
              onCheckedChange={(checked) => onChange({ ...choices, incognito: checked })}
              data-aside-incognito=""
            >
              {gt`Incognito`}
            </MenuCheckboxItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

/**
 * Model and effort as one trigger beside Send, as Matter's model picker is. Aside keeps no model
 * catalog the CLI can read, so the list is its default and the models recent chats used.
 */
export function AsideModelPicker({ options, choices, onChange }: ControlProps) {
  const gt = useGT();
  const m = useMessages();
  const defaultSuffix = useDefaultSuffix();
  const model = choices.model ?? options.defaults.model;
  const effort = choices.effort ?? options.defaults.effort;
  const effortWord = effort === null ? null : m(ASIDE_EFFORT_LABELS[effort]);
  const label =
    model === null
      ? effortWord === null
        ? gt`Aside's default`
        : gt`Aside's default · ${{ effort: effortWord }}`
      : formatAsideModelLabel(model, effortWord);
  const recent = options.models.filter((choice) => choice.id !== options.defaults.model);

  return (
    <Menu>
      <MenuTrigger
        render={
          <ComposerControl
            className="min-w-0 max-w-56"
            aria-label={gt`Model and effort: ${{ label }}`}
            data-aside-model=""
          />
        }
      >
        <span className="min-w-0 truncate" data-composer-control-label="">
          {label}
        </span>
        <ChevronDownIcon aria-hidden="true" className="size-3.5 opacity-70" />
      </MenuTrigger>
      <MenuPopup align="end" className="max-h-96">
        <MenuRadioGroup
          value={choices.model ?? options.defaults.model ?? DEFAULT}
          onValueChange={(value) =>
            onChange({ ...choices, model: value === DEFAULT ? null : String(value) })
          }
        >
          <MenuGroup>
            <MenuGroupLabel>{gt`Aside's default`}</MenuGroupLabel>
            <MenuRadioItem value={options.defaults.model ?? DEFAULT} closeOnClick>
              {options.defaults.model === null
                ? gt`Default model`
                : formatAsideModelName(options.defaults.model)}
            </MenuRadioItem>
          </MenuGroup>
          {recent.length > 0 ? (
            <MenuGroup>
              <MenuGroupLabel>{gt`Recently used`}</MenuGroupLabel>
              {recent.map((choice) => (
                <MenuRadioItem key={choice.id} value={choice.id} closeOnClick>
                  {choice.label ?? formatAsideModelName(choice.id)}
                </MenuRadioItem>
              ))}
            </MenuGroup>
          ) : null}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>{gt`Effort`}</MenuGroupLabel>
          <MenuRadioGroup
            value={choices.effort ?? options.defaults.effort ?? DEFAULT}
            onValueChange={(value) => {
              const next = String(value);
              onChange({
                ...choices,
                effort: options.efforts.find((entry) => entry === next) ?? null,
              });
            }}
          >
            {options.defaults.effort === null ? (
              <MenuRadioItem value={DEFAULT} closeOnClick>
                {gt`Aside's default`}
              </MenuRadioItem>
            ) : null}
            {options.efforts.map((value) => (
              <MenuRadioItem key={value} value={value} closeOnClick>
                {defaultSuffix(value === options.defaults.effort, m(ASIDE_EFFORT_LABELS[value]))}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

/**
 * The folder permission the chat starts with, in the composer's under-tray as a thread's
 * permissions are: Aside's default until changed, Full access in amber.
 */
export function AsidePermissionControl({ options, choices, onChange }: ControlProps) {
  const gt = useGT();
  const m = useMessages();
  const defaultSuffix = useDefaultSuffix();
  if (options.permissions.length === 0) return null;
  const permission = choices.permission ?? options.defaults.permission;
  const word = (id: string) => {
    const known = PERMISSION_LABELS[id];
    return known === undefined ? id : m(known);
  };
  const label = permission === null ? gt`Aside's default` : word(permission);
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={gt`Folder access: ${{ label }}`}
            data-aside-permission={permission ?? "default"}
          />
        }
      >
        {label}
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>{gt`Folder access`}</MenuGroupLabel>
          <MenuRadioGroup
            value={permission ?? DEFAULT}
            onValueChange={(value) =>
              onChange({ ...choices, permission: value === DEFAULT ? null : String(value) })
            }
          >
            {options.defaults.permission === null ? (
              <MenuRadioItem value={DEFAULT} closeOnClick>
                {gt`Aside's default`}
              </MenuRadioItem>
            ) : null}
            {options.permissions.map((choice) => (
              <MenuRadioItem
                key={choice.id}
                value={choice.id}
                disabled={!choice.available}
                closeOnClick
              >
                <span className="flex flex-col">
                  <span>
                    {defaultSuffix(choice.id === options.defaults.permission, word(choice.id))}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {choice.id === "guard"
                      ? gt`Asks before touching other folders`
                      : gt`Works in any folder without asking`}
                  </span>
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
