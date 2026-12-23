import {
  MATTER_PROJECT_SORTS,
  MATTER_TIMELINE_GROUPINGS,
  MATTER_TIMELINE_SORTS,
} from "@t3tools/client-runtime/matter/timeline-feed";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../../hooks/useLocalStorage";

export const MATTER_SIDEBAR_LAYOUT_STORAGE_KEY = "mattr:sidebar:layout:v1";
const MATTER_SIDEBAR_INBOX_PROJECT_STORAGE_KEY = "mattr:sidebar:inbox-project:v1";
export const MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY = "mattr:sidebar:timeline-subagents:v1";
const MATTER_SUBAGENT_STEP_ALIGN_STORAGE_KEY = "mattr:sidebar:subagent-step-align:v1";
const MATTER_TIMELINE_SORT_STORAGE_KEY = "mattr:sidebar:timeline-sort:v1";
const MATTER_TIMELINE_GROUPING_STORAGE_KEY = "mattr:sidebar:timeline-grouping:v1";
const MATTER_PROJECT_SORT_STORAGE_KEY = "mattr:sidebar:timeline-project-sort:v1";
const MATTER_PROJECT_ORDER_STORAGE_KEY = "mattr:sidebar:timeline-project-order:v1";
const MATTER_SIDEBAR_HIDDEN_METERS_STORAGE_KEY = "mattr:sidebar:hidden-usage-meters:v1";

const NullableKey = Schema.NullOr(Schema.String);

/**
 * Timeline is the only sidebar body; the key stays because tests opt into it by saving any value
 * there (old devices hold the retired "inbox", "spaces" or "classic", which load Timeline too).
 * Tests with nothing saved keep upstream's sidebar, so its suites, and every suite that renders the
 * app shell, see the structure they assert on.
 */
export function useMatterSidebarBody(): boolean {
  const [saved] = useLocalStorage<string | null, string | null>(
    MATTER_SIDEBAR_LAYOUT_STORAGE_KEY,
    null,
    NullableKey,
  );
  return saved !== null || import.meta.env.MODE !== "test";
}

/** The project the Timeline is scoped to; null shows all activity. */
export function useMatterInboxProjectFilter() {
  return useLocalStorage<string | null, string | null>(
    MATTER_SIDEBAR_INBOX_PROJECT_STORAGE_KEY,
    null,
    NullableKey,
  );
}

const HiddenUsageMeters = Schema.Array(Schema.String);

/** Providers, by driver, whose usage meters the sidebar footer leaves out. */
export function useMatterHiddenUsageMeters() {
  return useLocalStorage<ReadonlyArray<string>, ReadonlyArray<string>>(
    MATTER_SIDEBAR_HIDDEN_METERS_STORAGE_KEY,
    [],
    HiddenUsageMeters,
  );
}

/** Tests keep the nested rows their suites assert on. */
export const DEFAULT_MATTER_TIMELINE_SUBAGENTS = import.meta.env.MODE === "test";

/** Timeline nests a thread's running subagents under it while this is on. */
export function useMatterTimelineSubagents() {
  return useLocalStorage(
    MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY,
    DEFAULT_MATTER_TIMELINE_SUBAGENTS,
    Schema.Boolean,
  );
}

const MatterSubagentStepAlign = Schema.Literals(["inline", "right"]);

export function useMatterSubagentStepAlign() {
  return useLocalStorage(MATTER_SUBAGENT_STEP_ALIGN_STORAGE_KEY, "inline", MatterSubagentStepAlign);
}

const MatterTimelineSort = Schema.Literals(MATTER_TIMELINE_SORTS);

/** Timeline's feed order and day buckets: by last activity, by when threads began, or by title. */
export function useMatterTimelineSort() {
  return useLocalStorage(MATTER_TIMELINE_SORT_STORAGE_KEY, "updated", MatterTimelineSort);
}

const MatterTimelineGrouping = Schema.Literals(MATTER_TIMELINE_GROUPINGS);

/** What Timeline's sections stand for: activity, projects, status, machines, or one flat list. */
export function useMatterTimelineGrouping() {
  return useLocalStorage(MATTER_TIMELINE_GROUPING_STORAGE_KEY, "activity", MatterTimelineGrouping);
}

const MatterProjectSort = Schema.Literals(MATTER_PROJECT_SORTS);

/** The order of the project sections while Timeline is grouped by project. */
export function useMatterProjectSort() {
  return useLocalStorage(MATTER_PROJECT_SORT_STORAGE_KEY, "recent", MatterProjectSort);
}

const NO_ORDER: ReadonlyArray<string> = [];
const ProjectOrder = Schema.Array(Schema.String);

/** The project order set by hand, as section ids; empty until someone chooses Manual. */
export function useMatterProjectOrder() {
  return useLocalStorage<ReadonlyArray<string>, ReadonlyArray<string>>(
    MATTER_PROJECT_ORDER_STORAGE_KEY,
    NO_ORDER,
    ProjectOrder,
  );
}
