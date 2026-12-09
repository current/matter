import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";

export function AsideDisabled() {
  const gt = useGT();
  return (
    <SidebarInset className="h-dvh min-h-0">
      <Empty className="flex-1" data-matter-content-unavailable="">
        <EmptyHeader>
          <EmptyTitle>{gt`Aside is turned off`}</EmptyTitle>
          <EmptyDescription>
            <T>Turn on the Aside add-on in Settings to open Aside chats here.</T>
          </EmptyDescription>
        </EmptyHeader>
        <Button
          size="sm"
          variant="outline"
          render={<Link to="/settings/addons" hash="addon-aside" />}
        >
          <T>Add-on settings</T>
        </Button>
      </Empty>
    </SidebarInset>
  );
}
