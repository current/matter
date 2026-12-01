import { createFileRoute } from "@tanstack/react-router";

import CanvasLibraryView from "../components/matterDesign/CanvasLibraryView";
import { MatterDesignRoute } from "../components/matterDesign/MatterDesignRoute";
import { validateMatterDesignSearch } from "../components/matterDesign/matterDesignSearch";

export const Route = createFileRoute("/_chat/design/")({
  validateSearch: validateMatterDesignSearch,
  component: DesignLibraryRoute,
});

function DesignLibraryRoute() {
  const { env } = Route.useSearch();
  return (
    <MatterDesignRoute env={env}>
      <CanvasLibraryView key={env ?? ""} />
    </MatterDesignRoute>
  );
}
