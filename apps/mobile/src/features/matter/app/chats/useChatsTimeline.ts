import { useAtomValue } from "@effect/atom-react";
import { useMemo } from "react";

import { scopedProjectKey } from "../../../../lib/scopedEntities";
import { useProjects } from "../../../../state/entities";
import { steadyNavigationThreadShellsAtom } from "../../../../state/threads";
import { useLaunchingThreads } from "../../../../state/use-pending-new-tasks";
import { useThreadListNow } from "../../../threads/use-thread-list-now";
import { useMatterTimelineFolds } from "../../timeline/matterTimelineFolds";
import { buildMatterTimelineItems } from "../../timeline/matterTimelineList";
import { buildChatsList } from "./chatsTimeline";

/** Every machine's chats as the Timeline lists them, refreshed each minute for ages. */
export function useChatsTimeline() {
  const threads = useLaunchingThreads(useAtomValue(steadyNavigationThreadShellsAtom));
  const projects = useProjects();
  const now = useThreadListNow(threads);
  const { folds, loaded } = useMatterTimelineFolds();
  const projectNameByKey = useMemo(
    () =>
      new Map(
        projects.map((project) => [
          scopedProjectKey(project.environmentId, project.id),
          project.title,
        ]),
      ),
    [projects],
  );
  const projectByKey = useMemo(
    () =>
      new Map(
        projects.map((project) => [scopedProjectKey(project.environmentId, project.id), project]),
      ),
    [projects],
  );
  const items = useMemo(
    () => [...buildMatterTimelineItems({ threads, projectNameByKey, nowIso: now }).values()],
    [threads, projectNameByKey, now],
  );
  const entries = useMemo(
    () => buildChatsList({ items, nowMs: Date.parse(now), folds }),
    [items, now, folds],
  );
  return {
    entries,
    items,
    nowMs: Date.parse(now),
    projectByKey,
    loaded,
    empty: items.length === 0,
  };
}
