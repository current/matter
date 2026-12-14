import {
  type ClaudeCloudPermissionLevel,
  ClaudeCloudPermissionLevel as LevelSchema,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";

import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { CLAUDE_CLOUD_PERMISSION_HINTS, CLAUDE_CLOUD_PERMISSION_OPTIONS } from "./claudeCloudCopy";

const isLevel = (value: unknown): value is ClaudeCloudPermissionLevel =>
  typeof value === "string" && (LevelSchema.literals as ReadonlyArray<string>).includes(value);

/** Upstream's permission modes for a cloud launch; the session keeps the level it starts with. */
export function ClaudeCloudPermissionSelect({
  value,
  onChange,
  disabled,
  className,
}: {
  value: ClaudeCloudPermissionLevel;
  onChange: (level: ClaudeCloudPermissionLevel) => void;
  disabled?: boolean;
  className?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { label } = runtimeModeConfig[value];
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (isLevel(next)) onChange(next);
      }}
    >
      <SelectTrigger
        size="sm"
        className={className}
        aria-label={gt`Permissions`}
        data-claude-cloud-permission={value}
      >
        <SelectValue>{m(label)}</SelectValue>
      </SelectTrigger>
      {/* Hints wrap rather than widen the menu past a wide field, without squeezing a narrow one. */}
      <SelectPopup className="max-w-[max(calc(var(--anchor-width)+1.75rem),24rem)]">
        {CLAUDE_CLOUD_PERMISSION_OPTIONS.map((mode) => {
          const option = runtimeModeConfig[mode];
          const OptionIcon = option.icon;
          return (
            <SelectItem key={mode} value={mode} disabled={mode === "full-access"}>
              <span className="flex items-start gap-2 py-0.5">
                <OptionIcon aria-hidden="true" className="mt-0.5 size-3.5" />
                <span className="flex flex-col">
                  <span>{m(option.label)}</span>
                  <span className="text-xs text-pretty text-muted-foreground">
                    {m(CLAUDE_CLOUD_PERMISSION_HINTS[mode])}
                  </span>
                </span>
              </span>
            </SelectItem>
          );
        })}
      </SelectPopup>
    </Select>
  );
}
