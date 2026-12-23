import {
  isPayPerUseProvider,
  withMatterAccountSwitchable,
} from "@t3tools/client-runtime/matter/delegation-settings";
import type { ProviderInstanceId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { Checkbox } from "../ui/checkbox";

/** Matter: which instances automatic account switching (or delegation) may move work onto. */
export function MatterSwitchableAccounts({
  entries,
  excludedInstanceIds,
  disabled,
  legend,
  isChecked,
  onToggleEntry,
  onChange,
}: {
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly excludedInstanceIds: ReadonlyArray<ProviderInstanceId>;
  readonly disabled: boolean;
  readonly legend?: string;
  readonly isChecked?: (entry: ProviderInstanceEntry) => boolean;
  readonly onToggleEntry?: (entry: ProviderInstanceEntry, checked: boolean) => void;
  readonly onChange: (excludedInstanceIds: ReadonlyArray<ProviderInstanceId>) => void;
}) {
  const gt = useGT();
  const candidates = entries.filter((entry) => entry.enabled);
  if (candidates.length === 0) return null;
  return (
    <fieldset className="mt-2 mb-2 border-l-2 border-border/60 ps-3">
      <legend className="pb-1 text-xs text-muted-foreground">
        {legend ?? gt`Can be switched to`}
      </legend>
      <ul>
        {candidates.map((entry) => {
          const payPerUse = entry.snapshot !== undefined && isPayPerUseProvider(entry.snapshot);
          const checked = isChecked
            ? isChecked(entry)
            : !excludedInstanceIds.includes(entry.instanceId);
          return (
            <li key={entry.instanceId}>
              <label className="flex cursor-pointer items-center gap-2.5 py-1 text-sm has-data-disabled:cursor-default">
                <Checkbox
                  checked={checked}
                  disabled={disabled}
                  onCheckedChange={(switchable) => {
                    if (onToggleEntry) {
                      onToggleEntry(entry, switchable);
                    } else {
                      onChange(
                        withMatterAccountSwitchable(
                          excludedInstanceIds,
                          entry.instanceId,
                          switchable,
                        ),
                      );
                    }
                  }}
                />
                <span className="min-w-0 truncate">{entry.displayName}</span>
                <span className="min-w-0 truncate text-xs text-muted-foreground">
                  {payPerUse ? gt`Pay-per-use` : entry.instanceId}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
