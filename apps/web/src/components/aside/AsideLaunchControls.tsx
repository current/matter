import type {
  AsideLaunchChoice,
  AsideLaunchChoices,
  AsideLaunchOptions,
} from "@t3tools/client-runtime/matter/aside";
import type { AsideEffort } from "@t3tools/contracts";
import { msg, type Msg, useGT, useMessages } from "gt-react";
import { SlidersHorizontalIcon } from "lucide-react";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

/** A select can't hold null, so Aside's own default has a stand-in id. */
const DEFAULT = "__aside_default__";

const EFFORT_LABELS: Readonly<Record<AsideEffort, string | Msg>> = {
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
  guard: msg({ context: "Aside permission mode: asks before risky actions" })`Guard`,
  "full-access": msg({ context: "Aside permission mode" })`Full access`,
};

const SPEED_LABELS: Readonly<Record<string, string | Msg>> = {
  default: msg({ context: "Aside browsing speed" })`Standard`,
  fast: msg({ context: "Aside browsing speed" })`Fast`,
  ultrafast: msg({ context: "Aside browsing speed" })`Ultrafast`,
};

/**
 * What a new Aside chat starts with, as Aside's own composer offers it: model and effort beside
 * the send button, speed, permission, profile and incognito in one menu. A control the server
 * offers no choices for is left out, so the chat starts on Aside's default for it.
 */
export function AsideLaunchControls({
  options,
  choices,
  onChange,
}: {
  readonly options: AsideLaunchOptions;
  readonly choices: AsideLaunchChoices;
  readonly onChange: (next: AsideLaunchChoices) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const choiceLabel = (choice: AsideLaunchChoice) => choice.label ?? choice.id;
  // Aside names models `provider/model`; its picker shows the model part.
  const modelLabel = (choice: AsideLaunchChoice) =>
    choice.label ?? choice.id.slice(choice.id.indexOf("/") + 1);
  const knownLabel =
    (labels: Readonly<Record<string, string | Msg>>) => (choice: AsideLaunchChoice) => {
      const known = labels[choice.id];
      return choice.label ?? (known === undefined ? choice.id : m(known));
    };
  const defaultSuffix = (isDefault: boolean, label: string) =>
    isDefault ? gt`${{ label }} (default)` : label;

  const model = choices.model ?? options.defaults.model;
  const effort = choices.effort ?? options.defaults.effort;
  const modelChoice = options.models.find((choice) => choice.id === model);

  const menuSections = [
    { key: "speed", title: gt`Speed`, list: options.speeds, label: knownLabel(SPEED_LABELS) },
    {
      key: "permission",
      title: gt`Permissions`,
      list: options.permissions,
      label: knownLabel(PERMISSION_LABELS),
    },
    { key: "profile", title: gt`Profile`, list: options.profiles, label: choiceLabel },
  ] as const;
  const shownSections = menuSections.filter((section) => section.list.length > 0);
  const summary = [
    ...shownSections.flatMap((section) => {
      const picked = choices[section.key];
      if (picked === null || picked === options.defaults[section.key]) return [];
      const choice = section.list.find((entry) => entry.id === picked);
      return choice ? [section.label(choice)] : [];
    }),
    ...(choices.incognito ? [gt`Incognito`] : []),
  ].join(" · ");

  return (
    <div className="flex min-w-0 items-center gap-0.5" data-aside-launch-controls="">
      {options.models.length > 0 ? (
        <Select
          value={choices.model ?? DEFAULT}
          onValueChange={(value) =>
            onChange({ ...choices, model: value === DEFAULT ? null : String(value) })
          }
        >
          <SelectTrigger
            size="compact"
            variant="ghost"
            className="w-auto min-w-0 max-w-40"
            aria-label={gt`Model`}
            data-aside-model=""
          >
            <SelectValue>{modelChoice ? modelLabel(modelChoice) : gt`Default model`}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {options.defaults.model === null ? (
              <SelectItem value={DEFAULT}>{gt`Default model`}</SelectItem>
            ) : null}
            {options.models.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                {defaultSuffix(choice.id === options.defaults.model, modelLabel(choice))}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}

      <Select
        value={choices.effort ?? DEFAULT}
        onValueChange={(value) => {
          const next = String(value);
          const picked = options.efforts.find((entry) => entry === next) ?? null;
          onChange({ ...choices, effort: picked });
        }}
      >
        <SelectTrigger
          size="compact"
          variant="ghost"
          className="w-auto min-w-0"
          aria-label={gt`Reasoning effort`}
          data-aside-effort=""
        >
          <SelectValue>
            {effort === null ? gt`Default effort` : m(EFFORT_LABELS[effort])}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {options.defaults.effort === null ? (
            <SelectItem value={DEFAULT}>{gt`Default effort`}</SelectItem>
          ) : null}
          {options.efforts.map((value) => (
            <SelectItem key={value} value={value}>
              {defaultSuffix(value === options.defaults.effort, m(EFFORT_LABELS[value]))}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>

      {shownSections.length > 0 || options.incognito ? (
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
            {shownSections.map((section, index) => (
              <Fragment key={section.key}>
                {index > 0 ? <MenuSeparator /> : null}
                <MenuGroup>
                  <MenuGroupLabel>{section.title}</MenuGroupLabel>
                  <MenuRadioGroup
                    value={choices[section.key] ?? options.defaults[section.key] ?? DEFAULT}
                    onValueChange={(value) =>
                      onChange({
                        ...choices,
                        [section.key]: value === DEFAULT ? null : String(value),
                      })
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
                {shownSections.length > 0 ? <MenuSeparator /> : null}
                <MenuCheckboxItem
                  checked={choices.incognito}
                  onCheckedChange={(checked) => onChange({ ...choices, incognito: checked })}
                >
                  {gt`Incognito`}
                </MenuCheckboxItem>
              </>
            ) : null}
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}
