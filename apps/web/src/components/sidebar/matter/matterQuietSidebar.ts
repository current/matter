import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useEffect } from "react";

import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useClientSettings } from "../../../hooks/useSettings";
import { environmentProjects } from "../../../state/projects";
import { allEnvironmentShellsBootstrappedAtom } from "../../../state/shell";
import { environmentThreadShells } from "../../../state/threads";

const QUIET_SIDEBAR_STORAGE_KEY = "mattr:sidebar:quiet:v1";
const SavedQuiet = Schema.NullOr(Schema.Boolean);

export type QuietSidebarEvidence = "loading" | "empty" | "chats" | "project";

const evidenceAtom = Atom.make((get): QuietSidebarEvidence => {
  if (get(environmentProjects.projectsAtom).some((project) => !project.isScratch)) return "project";
  if (!get(allEnvironmentShellsBootstrappedAtom)) return "loading";
  return get(environmentThreadShells.threadShellsAtom).length > 0 ? "chats" : "empty";
}).pipe(Atom.withLabel("matter:quiet-sidebar-evidence"));

/**
 * What this device remembers: true from an empty start, false for good once a project has been
 * seen. Chats that were there before anything was remembered count as existing data.
 */
export function nextQuietSidebar(
  saved: boolean | null,
  evidence: QuietSidebarEvidence,
): boolean | null {
  if (evidence === "project") return false;
  if (saved !== null || evidence === "loading") return saved;
  return evidence === "empty";
}

/** Whether a new install has had no project yet, so the sidebar leaves out what needs one. */
export function useMatterQuietSidebar(): boolean {
  const newInstall = useClientSettings((settings) => settings.matterNewInstallDefaults) === true;
  const evidence = useAtomValue(evidenceAtom);
  const [saved, setSaved] = useLocalStorage<boolean | null, boolean | null>(
    QUIET_SIDEBAR_STORAGE_KEY,
    null,
    SavedQuiet,
  );
  const next = nextQuietSidebar(saved, evidence);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records on this device that a project arrived over the wire, so removing it later doesn't hide the pages again
  useEffect(() => {
    if (newInstall && next !== saved) setSaved(next);
  }, [newInstall, next, saved, setSaved]);
  return newInstall && next !== false;
}
