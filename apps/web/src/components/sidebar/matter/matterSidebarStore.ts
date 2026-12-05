import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { useLocalStorage } from "../../../hooks/useLocalStorage";

export const MATTER_SIDEBAR_LAYOUT_STORAGE_KEY = "mattr:sidebar:layout:v1";
const MATTER_SIDEBAR_INBOX_PROJECT_STORAGE_KEY = "mattr:sidebar:inbox-project:v1";
const MATTER_SIDEBAR_SORT_STORAGE_KEY = "mattr:sidebar:sort:v1";
const MATTER_SIDEBAR_COLLAPSED_GROUPS_STORAGE_KEY = "mattr:sidebar:collapsed-groups:v1";
export const MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY = "mattr:sidebar:timeline-subagents:v1";
const MATTER_TIMELINE_SORT_STORAGE_KEY = "mattr:sidebar:timeline-sort:v1";
const MATTER_SIDEBAR_HIDDEN_METERS_STORAGE_KEY = "mattr:sidebar:hidden-usage-meters:v1";

/** The layouts a user can pick. Default keeps its old "inbox" storage value so saved choices load. */
export const MatterSidebarLayout = Schema.Literals(["inbox", "timeline"]);
export type MatterSidebarLayout = typeof MatterSidebarLayout.Type;

export const DEFAULT_MATTER_SIDEBAR_LAYOUT: MatterSidebarLayout = "inbox";

/** Spaces and Classic were removed; a device that saved either loads Default. */
export const StoredMatterSidebarLayout = Schema.Literals([
  "inbox",
  "timeline",
  "spaces",
  "classic",
]).pipe(
  Schema.decodeTo(
    MatterSidebarLayout,
    SchemaTransformation.transform({
      decode: (stored): MatterSidebarLayout => (stored === "timeline" ? "timeline" : "inbox"),
      encode: (layout) => layout,
    }),
  ),
);

const NullableKey = Schema.NullOr(Schema.String);
const SavedMatterSidebarLayout = Schema.NullOr(StoredMatterSidebarLayout);

export function useMatterSidebarLayout() {
  return useLocalStorage(
    MATTER_SIDEBAR_LAYOUT_STORAGE_KEY,
    DEFAULT_MATTER_SIDEBAR_LAYOUT,
    StoredMatterSidebarLayout,
  );
}

/**
 * The custom body the sidebar draws. Null only in tests with no saved layout: they keep the
 * upstream sidebar so its suites, and every suite that renders the app shell, see the structure
 * they assert on.
 */
export function useMatterSidebarBody(): MatterSidebarLayout | null {
  const [saved] = useLocalStorage<MatterSidebarLayout | null, string | null>(
    MATTER_SIDEBAR_LAYOUT_STORAGE_KEY,
    null,
    SavedMatterSidebarLayout,
  );
  return saved ?? (import.meta.env.MODE === "test" ? null : DEFAULT_MATTER_SIDEBAR_LAYOUT);
}

/** The project the default layout is scoped to; null shows all activity. */
export function useMatterInboxProjectFilter() {
  return useLocalStorage<string | null, string | null>(
    MATTER_SIDEBAR_INBOX_PROJECT_STORAGE_KEY,
    null,
    NullableKey,
  );
}

const MatterSortMode = Schema.Literals(["project", "recent"]);

/** The default layout's list order: grouped by project, or one list by recency. */
export function useMatterSortMode() {
  return useLocalStorage(MATTER_SIDEBAR_SORT_STORAGE_KEY, "project", MatterSortMode);
}

const CollapsedGroups = Schema.Array(Schema.String);

/** Project groups folded in the default layout. */
export function useMatterCollapsedGroups() {
  return useLocalStorage<ReadonlyArray<string>, ReadonlyArray<string>>(
    MATTER_SIDEBAR_COLLAPSED_GROUPS_STORAGE_KEY,
    [],
    CollapsedGroups,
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

/** Timeline nests a thread's running subagents under it while this is on. */
export function useMatterTimelineSubagents() {
  return useLocalStorage(MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY, true, Schema.Boolean);
}

const MatterTimelineSort = Schema.Literals(["updated", "created"]);

/** Timeline's feed order and day buckets: by last activity or by when threads began. */
export function useMatterTimelineSort() {
  return useLocalStorage(MATTER_TIMELINE_SORT_STORAGE_KEY, "updated", MatterTimelineSort);
}
