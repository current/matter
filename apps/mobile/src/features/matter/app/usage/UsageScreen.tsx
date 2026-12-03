import { useAtomValue } from "@effect/atom-react";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react-native";

import { useNowMinuteMs } from "../../../../lib/clock";
import { environmentPresentations } from "../../../../state/presentation";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MPlaceholderNote } from "../ui/MPlaceholder";
import { MGroupedScreen } from "../ui/MScreen";

/**
 * Every provider's limits across your machines, as plain rows (phase 2, package E, adds the
 * meters, resets, reset credits and spend).
 */
export function UsageScreen() {
  const gt = useGT();
  const now = useNowMinuteMs();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  return (
    <MGroupedScreen>
      {pools.length === 0 ? (
        <MEmptyState
          symbol="gauge.with.dots.needle.0percent"
          title={gt("No Limits Reported")}
          description={gt("Providers on your connected machines haven't reported usage yet.")}
        />
      ) : (
        pools.map((pool) => (
          <MSection key={pool.driver} header={PROVIDER_DISPLAY_NAMES[pool.driver] ?? pool.driver}>
            {pool.windows.map((window) => (
              <MRow
                key={window.id}
                title={window.label}
                value={gt("{percent}% left", { percent: Math.round(window.remainingPercent) })}
              />
            ))}
          </MSection>
        ))
      )}
      <MPlaceholderNote
        description={gt("Meters, resets and spend are coming to this interface.")}
      />
    </MGroupedScreen>
  );
}
