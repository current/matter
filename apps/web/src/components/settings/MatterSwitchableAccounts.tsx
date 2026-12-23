import { isPayPerUseProvider } from "@t3tools/client-runtime/matter/delegation-settings";
import { useGT } from "gt-react";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { Checkbox } from "../ui/checkbox";

/** Matter: which instances automatic account switching (or delegation) may move work onto. */
export function MatterSwitchableAccounts({
  entries,
  isTicked,
  disabled,
  legend,
  onToggle,
}: {
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly isTicked: (entry: ProviderInstanceEntry) => boolean;
  readonly disabled: boolean;
  readonly legend?: string;
  readonly onToggle: (entry: ProviderInstanceEntry, ticked: boolean) => void;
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
        {candidates.map((entry) => (
          <li key={entry.instanceId}>
            <label className="flex cursor-pointer items-center gap-2.5 py-1 text-sm has-data-disabled:cursor-default">
              <Checkbox
                checked={isTicked(entry)}
                disabled={disabled}
                onCheckedChange={(ticked) => onToggle(entry, ticked)}
              />
              <span className="min-w-0 truncate">{entry.displayName}</span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {isPayPerUseProvider(entry.snapshot)
                  ? gt`${{ account: entry.instanceId }} · Pay-per-use`
                  : entry.instanceId}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
