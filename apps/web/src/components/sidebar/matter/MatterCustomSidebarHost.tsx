import { timelineFoldKey } from "@t3tools/client-runtime/matter/timeline-feed";

import { isElectron } from "../../../env";
import type { SidebarRouteReveal } from "../routeReveal";
import { SidebarChromeHeader } from "../SidebarChrome";
import { useSidebar } from "../../ui/sidebar";
import { usePublishRailPins } from "./MatterRailPins";
import { MatterSidebarMenus } from "./MatterSidebarActions.matter";
import { MatterTimelineSidebar } from "./MatterTimelineSidebar";
import { useMatterInboxProjectFilter, useMatterTimelineGrouping } from "./matterSidebarStore";
import { useTimelineFolds } from "./matterTimelineFolds";
import { useMatterSidebarModel, type MatterSidebarModel } from "./useMatterSidebarModel";

/** The fork's Timeline sidebar under upstream's chrome header. */
export function MatterCustomSidebarHost({
  routeReveal,
}: {
  routeReveal?: SidebarRouteReveal | undefined;
}) {
  const model = useMatterSidebarModel();
  const { isMobile, open, setOpen } = useSidebar();
  const [folds, setFolds] = useTimelineFolds();
  const [grouping] = useMatterTimelineGrouping();
  const [projectFilter, setProjectFilter] = useMatterInboxProjectFilter();
  usePublishRailPins(model);
  // A rail pin's menu opens over the closed sidebar, and titles are edited in their row.
  const startRename: MatterSidebarModel["actions"]["startRename"] = (item) => {
    if (!isMobile && !open) {
      setOpen(true);
      const pinnedFold = timelineFoldKey(grouping, "pinned");
      if (folds["pinned"] === false || folds[pinnedFold] === false) {
        setFolds({ ...folds, pinned: true, [pinnedFold]: true });
      }
      if (projectFilter !== item.projectKey) setProjectFilter(null);
    }
    model.actions.startRename(item);
  };
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-matter-sidebar-layout="timeline">
      <SidebarChromeHeader isElectron={isElectron} />
      <MatterTimelineSidebar model={model} routeReveal={routeReveal} />
      <MatterSidebarMenus model={{ ...model, actions: { ...model.actions, startRename } }} />
    </div>
  );
}
