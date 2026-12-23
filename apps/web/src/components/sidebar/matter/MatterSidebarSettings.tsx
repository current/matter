import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react";

import { useClientSettings } from "../../../hooks/useSettings";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../../../state/environments";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { SettingResetButton, SettingsRow } from "../../settings/settingsLayout";
import { useSearchableSetting } from "../../settings/settingsSearch";
import { Switch } from "../../ui/switch";
import { Checkbox } from "../../ui/checkbox";
import { MatterProviderMark } from "./MatterRailParts";
import { pickUsageMeters } from "./matterFinalSidebar.logic";
import {
  DEFAULT_MATTER_TIMELINE_SUBAGENTS,
  useMatterHiddenUsageMeters,
  useMatterSubagentStepAlign,
  useMatterTimelineSubagents,
} from "./matterSidebarStore";

/** Settings → Appearance rows for the Timeline sidebar; saved on this device. */
export function MatterSidebarSettings() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [showSubagents, setShowSubagents] = useMatterTimelineSubagents();
  const [align, setAlign] = useMatterSubagentStepAlign();
  return (
    <>
      <SettingsRow
        {...searchableSetting("matter-timeline-subagents")}
        description={gt`Nest a thread's running subagents under it. Each one leaves the list when it finishes.`}
        devicePreference
        resetAction={
          showSubagents !== DEFAULT_MATTER_TIMELINE_SUBAGENTS ? (
            <SettingResetButton
              ariaLabel={gt`Reset show active subagents to default`}
              onClick={() => setShowSubagents(DEFAULT_MATTER_TIMELINE_SUBAGENTS)}
            />
          ) : null
        }
        control={
          <Switch
            checked={showSubagents}
            onCheckedChange={(checked) => setShowSubagents(Boolean(checked))}
            aria-label={gt`Show active subagents`}
          />
        }
      />
      {showSubagents ? (
        <SettingsRow
          {...searchableSetting("matter-subagent-step-align")}
          devicePreference
          resetAction={
            align === "inline" ? null : (
              <SettingResetButton
                ariaLabel={gt`Reset subagent status alignment to default`}
                onClick={() => setAlign("inline")}
              />
            )
          }
          control={
            <MatterSegmented
              label={gt`Subagent status alignment`}
              value={align}
              options={[
                { value: "inline", label: gt({ context: "next to the subagent name" })`Inline` },
                { value: "right", label: gt({ context: "right-aligned subagent status" })`Right` },
              ]}
              onChange={setAlign}
            />
          }
        />
      ) : null}
      <MatterUsageMetersSetting />
    </>
  );
}

/** Which providers' limits the Timeline footer and the status bar show; saved on this device. */
function MatterUsageMetersSetting() {
  const gt = useGT();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const searchableSetting = useSearchableSetting();
  const [hidden, setHidden] = useMatterHiddenUsageMeters();
  const primaryId = usePrimaryEnvironmentId();
  const providers = useEnvironmentProviders();
  // By name, so the list doesn't reorder as usage moves.
  const available = pickUsageMeters(
    primaryId === null ? [] : (providers.get(primaryId) ?? []),
    Number.POSITIVE_INFINITY,
  ).toSorted((left, right) => left.providerName.localeCompare(right.providerName));
  if (available.length === 0) return null;
  const shownCount = available.filter((meter) => !hidden.includes(meter.driver)).length;
  return (
    <SettingsRow
      {...searchableSetting("matter-usage-meters")}
      description={gt`Choose which providers' limits show at the bottom of the sidebar.`}
      devicePreference
      resetAction={
        hidden.length > 0 ? (
          <SettingResetButton
            ariaLabel={gt`Show every usage meter`}
            onClick={() => setHidden([])}
          />
        ) : null
      }
    >
      <fieldset className="mt-2 mb-2 border-l-2 border-border/60 ps-3">
        <legend className="pb-1 text-xs text-muted-foreground">{gt`Show in the sidebar`}</legend>
        <ul>
          {available.map((meter) => {
            const shown = !hidden.includes(meter.driver);
            return (
              <li key={meter.driver}>
                <label className="flex cursor-pointer items-center gap-2.5 py-1 text-sm has-data-disabled:cursor-default">
                  <Checkbox
                    checked={shown}
                    // The last one stays, so the footer never goes blank without a reason.
                    disabled={shown && shownCount === 1}
                    onCheckedChange={(next) =>
                      setHidden(
                        next
                          ? hidden.filter((driver) => driver !== meter.driver)
                          : [...hidden, meter.driver],
                      )
                    }
                  />
                  <span className={shown ? undefined : "opacity-50 grayscale"}>
                    <MatterProviderMark driver={meter.driver} />
                  </span>
                  <span
                    className={
                      shown ? "min-w-0 truncate" : "min-w-0 truncate text-muted-foreground"
                    }
                  >
                    {meter.providerName}
                  </span>
                  <span className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">
                    {showUsed
                      ? gt`${{ used: usageLimitDisplayPercent(meter.remainingPercent, true) }}% used`
                      : gt`${{ remaining: meter.remainingPercent }}% left`}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
    </SettingsRow>
  );
}
