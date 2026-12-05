import { isElectron } from "../../../env";
import type { SidebarRouteReveal } from "../routeReveal";
import { SidebarChromeHeader } from "../SidebarChrome";
import { MatterDefaultSidebar } from "./MatterDefaultSidebar";
import { MatterSidebarMenus } from "./MatterSidebarActions.matter";
import { MatterTimelineSidebar } from "./MatterTimelineSidebar";
import type { MatterSidebarLayout } from "./matterSidebarStore";
import { useMatterSidebarModel } from "./useMatterSidebarModel";

/** The fork's sidebar bodies under upstream's chrome header; each carries its own footer. */
export function MatterCustomSidebarHost({
  layout,
  routeReveal,
}: {
  layout: MatterSidebarLayout;
  routeReveal?: SidebarRouteReveal | undefined;
}) {
  const model = useMatterSidebarModel();
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-matter-sidebar-layout={layout}>
      <SidebarChromeHeader isElectron={isElectron} />
      {layout === "timeline" ? (
        <MatterTimelineSidebar model={model} routeReveal={routeReveal} />
      ) : (
        <MatterDefaultSidebar model={model} />
      )}
      <MatterSidebarMenus model={model} />
    </div>
  );
}
