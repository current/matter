/* oxlint-disable shadcn/no-unknown-classes -- the `mk-*` classes come from matter/kit.css, which loads outside Tailwind. */
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import {
  MATTER_PROJECT_SORTS,
  MATTER_TIMELINE_GROUPINGS,
  MATTER_TIMELINE_SORTS,
  type MatterProjectSort,
  type MatterTimelineGrouping,
  type MatterTimelineSort,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { useGT } from "gt-react";

import { useConnectedEnvironmentIds } from "../../../state/environments";
import { MatterMenuRadioItem } from "./MatterRailParts";

/** The names of Timeline's groupings and orders, as the view menu and Settings show them. */
export function useTimelineViewLabels() {
  const gt = useGT();
  return {
    grouping: {
      activity: gt({ context: "group threads by" })`Activity`,
      project: gt({ context: "group threads by" })`Project`,
      status: gt({ context: "group threads by" })`Status`,
      machine: gt({ context: "group threads by" })`Machine`,
      none: gt({ context: "do not group threads" })`None`,
    } satisfies Record<MatterTimelineGrouping, string>,
    sort: {
      updated: gt`Last update`,
      created: gt({ context: "sort threads by when they were created" })`Created`,
      name: gt({ context: "sort threads by title" })`Name`,
    } satisfies Record<MatterTimelineSort, string>,
    projectSort: {
      recent: gt({ context: "order projects by" })`Recent activity`,
      name: gt({ context: "order projects by" })`Name`,
      manual: gt({ context: "the user orders projects by hand" })`Manual`,
    } satisfies Record<MatterProjectSort, string>,
  };
}

/** Machine is a choice only while there is more than one, or once it has been picked. */
export function useTimelineGroupings(
  current: MatterTimelineGrouping,
): ReadonlyArray<MatterTimelineGrouping> {
  const several = useConnectedEnvironmentIds().length > 1;
  return MATTER_TIMELINE_GROUPINGS.filter(
    (grouping) => grouping !== "machine" || several || current === "machine",
  );
}

function ChoiceGroup<T extends string>({
  title,
  value,
  options,
  labels,
  onChange,
}: {
  title: string;
  value: T;
  options: ReadonlyArray<T>;
  labels: Readonly<Record<T, string>>;
  onChange: (value: T) => void;
}) {
  return (
    <MenuPrimitive.Group>
      <MenuPrimitive.GroupLabel className="mk-menu-label">{title}</MenuPrimitive.GroupLabel>
      <MenuPrimitive.RadioGroup value={value} onValueChange={(next: T) => onChange(next)}>
        {options.map((option) => (
          <MatterMenuRadioItem key={option} value={option} label={labels[option]} />
        ))}
      </MenuPrimitive.RadioGroup>
    </MenuPrimitive.Group>
  );
}

/** What the view menu leads with: how threads are grouped, then the order of each part. */
export function MatterTimelineViewChoices({
  grouping,
  onGrouping,
  sort,
  onSort,
  projectSort,
  onProjectSort,
}: {
  grouping: MatterTimelineGrouping;
  onGrouping: (grouping: MatterTimelineGrouping) => void;
  sort: MatterTimelineSort;
  onSort: (sort: MatterTimelineSort) => void;
  projectSort: MatterProjectSort;
  onProjectSort: (sort: MatterProjectSort) => void;
}) {
  const gt = useGT();
  const labels = useTimelineViewLabels();
  return (
    <>
      <ChoiceGroup
        title={gt({ context: "heading over the ways to group the thread list" })`Group by`}
        value={grouping}
        options={useTimelineGroupings(grouping)}
        labels={labels.grouping}
        onChange={onGrouping}
      />
      <MenuPrimitive.Separator className="mk-menu-sep" />
      {grouping === "project" ? (
        <>
          <ChoiceGroup
            title={gt`Order projects by`}
            value={projectSort}
            options={MATTER_PROJECT_SORTS}
            labels={labels.projectSort}
            onChange={onProjectSort}
          />
          <MenuPrimitive.Separator className="mk-menu-sep" />
        </>
      ) : null}
      <ChoiceGroup
        title={gt({ context: "heading over the ways to order the thread list" })`Sort`}
        value={sort}
        options={MATTER_TIMELINE_SORTS}
        labels={labels.sort}
        onChange={onSort}
      />
    </>
  );
}
