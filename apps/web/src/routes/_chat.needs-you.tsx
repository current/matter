import { createFileRoute } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { MatterInsetPage } from "../components/MatterInsetPage";
import { NeedsYouPage } from "../components/needsYou/NeedsYouPage";

function NeedsYou() {
  const gt = useGT();
  const { item } = Route.useSearch();
  return (
    <MatterInsetPage label={gt`Needs you`} breadcrumb={gt`Needs you`}>
      <NeedsYouPage focusKey={item} />
    </MatterInsetPage>
  );
}

export const Route = createFileRoute("/_chat/needs-you")({
  component: NeedsYou,
  validateSearch: (search: Record<string, unknown>): { item?: string } =>
    typeof search.item === "string" && search.item ? { item: search.item } : {},
});
