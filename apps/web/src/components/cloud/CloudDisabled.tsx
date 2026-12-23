import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";

/** A Claude Cloud route while the add-on is off: a pointer to Settings, loading nothing. */
export function CloudDisabled() {
  const gt = useGT();
  return (
    <SidebarInset className="h-dvh min-h-0">
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>{gt`Claude Cloud is turned off`}</EmptyTitle>
          <EmptyDescription>
            <T>Turn on the Claude Cloud add-on in Settings to open cloud sessions here.</T>
          </EmptyDescription>
        </EmptyHeader>
        <Button
          size="sm"
          variant="outline"
          render={<Link to="/settings/addons" hash="addon-claude-cloud" />}
        >
          <T>Add-on settings</T>
        </Button>
      </Empty>
    </SidebarInset>
  );
}
