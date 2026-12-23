import {
  MATTER_PROJECT_SORTS,
  MATTER_TIMELINE_SORTS,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react";

import { useClientSettings } from "../../../hooks/useSettings";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../../../state/environments";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { SettingResetButton, SettingsRow } from "../../settings/settingsLayout";
import { useSearchableSetting } from "../../settings/settingsSearch";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Switch } from "../../ui/switch";
import { Checkbox } from "../../ui/checkbox";
import { MatterProviderMark } from "./MatterRailParts";
import { pickUsageMeters } from "./matterFinalSidebar.logic";
import {
  DEFAULT_MATTER_TIMELINE_SUBAGENTS,
  useMatterHiddenUsageMeters,
  useMatterProjectSort,
  useMatterSubagentStepAlign,
  useMatterTimelineGrouping,
  useMatterTimelineSort,
  useMatterTimelineSubagents,
} from "./matterSidebarStore";
import { useTimelineGroupings, useTimelineViewLabels } from "./MatterTimelineViewMenu.matter";

function ChoiceSelect<T extends string>({
  label,
  value,
  options,
  labels,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<T>;
  labels: Readonly<Record<T, string>>;
  onChange: (value: T) => void;
}) {
  return (
    <Select value={value} onValueChange={(next) => next !== null && onChange(next)}>
      <SelectTrigger size="sm" className="w-full sm:w-auto" aria-label={label}>
        <SelectValue>{labels[value]}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {options.map((option) => (
          <SelectItem hideIndicator key={option} value={option}>
            {labels[option]}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** The sidebar's view menu, as settings. */
function TimelineViewSettings() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const labels = useTimelineViewLabels();
  const [grouping, setGrouping] = useMatterTimelineGrouping();
  const [sort, setSort] = useMatterTimelineSort();
  const [projectSort, setProjectSort] = useMatterProjectSort();
  return (
    <>
      <SettingsRow
        {...searchableSetting("matter-timeline-grouping")}
        description={gt`Threads that need you and pinned threads stay on top in every grouping.`}
        devicePreference
        resetAction={
          grouping === "activity" ? null : (
            <SettingResetButton
              ariaLabel={gt`Reset thread grouping to default`}
              onClick={() => setGrouping("activity")}
            />
          )
        }
        control={
          <ChoiceSelect
            label={gt`Group threads by`}
            value={grouping}
            options={useTimelineGroupings(grouping)}
            labels={labels.grouping}
            onChange={setGrouping}
          />
        }
      />
      {grouping === "project" ? (
        <SettingsRow
          {...searchableSetting("matter-timeline-project-sort")}
          description={
            projectSort === "manual"
              ? gt`Drag a project's header in the sidebar, or focus it and press Option or Alt with the up and down arrows.`
              : gt`Order of the project sections in the sidebar.`
          }
          devicePreference
          resetAction={
            projectSort === "recent" ? null : (
              <SettingResetButton
                ariaLabel={gt`Reset project section order to default`}
                onClick={() => setProjectSort("recent")}
              />
            )
          }
          control={
            <ChoiceSelect
              label={gt`Order projects by`}
              value={projectSort}
              options={MATTER_PROJECT_SORTS}
              labels={labels.projectSort}
              onChange={setProjectSort}
            />
          }
        />
      ) : null}
      <SettingsRow
        {...searchableSetting("matter-timeline-sort")}
        devicePreference
        resetAction={
          sort === "updated" ? null : (
            <SettingResetButton
              ariaLabel={gt`Reset thread order to default`}
              onClick={() => setSort("updated")}
            />
          )
        }
        control={
          <ChoiceSelect
            label={gt`Sort threads by`}
            value={sort}
            options={MATTER_TIMELINE_SORTS}
            labels={labels.sort}
            onChange={setSort}
          />
        }
      />
    </>
  );
}

/** Settings → Sidebar rows for the Timeline sidebar; saved on this device. */
export function MatterSidebarSettings() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [showSubagents, setShowSubagents] = useMatterTimelineSubagents();
  const [align, setAlign] = useMatterSubagentStepAlign();
  return (
    <>
      <TimelineViewSettings />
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
    </>
  );
}

/** Which providers' limits the Timeline footer and the status bar show; saved on this device. */
export function MatterUsageMetersSetting() {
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
