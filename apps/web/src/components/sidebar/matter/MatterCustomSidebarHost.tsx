import { isElectron } from "../../../env";
import type { SidebarRouteReveal } from "../routeReveal";
import { SidebarChromeHeader } from "../SidebarChrome";
import { MatterSidebarMenus } from "./MatterSidebarActions.matter";
import { MatterTimelineSidebar } from "./MatterTimelineSidebar";
import { useMatterSidebarModel } from "./useMatterSidebarModel";

/** The fork's Timeline sidebar under upstream's chrome header. */
export function MatterCustomSidebarHost({
  routeReveal,
}: {
  routeReveal?: SidebarRouteReveal | undefined;
}) {
  const model = useMatterSidebarModel();
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-matter-sidebar-layout="timeline">
      <SidebarChromeHeader isElectron={isElectron} />
      <MatterTimelineSidebar model={model} routeReveal={routeReveal} />
      <MatterSidebarMenus model={model} />
    </div>
  );
}
