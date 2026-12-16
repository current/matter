import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../../hooks/useLocalStorage";

export const MATTER_SIDEBAR_LAYOUT_STORAGE_KEY = "mattr:sidebar:layout:v1";
const MATTER_SIDEBAR_INBOX_PROJECT_STORAGE_KEY = "mattr:sidebar:inbox-project:v1";
export const MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY = "mattr:sidebar:timeline-subagents:v1";
const MATTER_TIMELINE_SORT_STORAGE_KEY = "mattr:sidebar:timeline-sort:v1";
const MATTER_SIDEBAR_HIDDEN_METERS_STORAGE_KEY = "mattr:sidebar:hidden-usage-meters:v1";
export const MATTER_CREW_IDLE_SERVICES_STORAGE_KEY = "mattr:sidebar:crew-idle-services:v1";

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
const DEFAULT_MATTER_TIMELINE_SUBAGENTS = import.meta.env.MODE === "test";

/** Timeline nests a thread's running subagents under it while this is on. */
export function useMatterTimelineSubagents() {
  return useLocalStorage(
    MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY,
    DEFAULT_MATTER_TIMELINE_SUBAGENTS,
    Schema.Boolean,
  );
}

const MatterTimelineSort = Schema.Literals(["updated", "created"]);

/** Timeline's feed order and day buckets: by last activity or by when threads began. */
export function useMatterTimelineSort() {
  return useLocalStorage(MATTER_TIMELINE_SORT_STORAGE_KEY, "updated", MatterTimelineSort);
}

const CrewIdleServices = Schema.Record(Schema.String, Schema.Boolean);
const DEFAULT_CREW_IDLE_SERVICES: Readonly<Record<string, boolean>> = {};

/** Per-device preference for keeping idle Claude Cloud / Aside rows expanded in Crew. */
export function useMatterCrewIdleServices() {
  return useLocalStorage<Readonly<Record<string, boolean>>, Readonly<Record<string, boolean>>>(
    MATTER_CREW_IDLE_SERVICES_STORAGE_KEY,
    DEFAULT_CREW_IDLE_SERVICES,
    CrewIdleServices,
  );
}
