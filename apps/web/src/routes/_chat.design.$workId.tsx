import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { createFileRoute } from "@tanstack/react-router";

import CanvasWorkView from "../components/matterDesign/CanvasWorkView";
import { MatterDesignRoute } from "../components/matterDesign/MatterDesignRoute";
import { validateMatterDesignSearch } from "../components/matterDesign/matterDesignSearch";

export const Route = createFileRoute("/_chat/design/$workId")({
  validateSearch: validateMatterDesignSearch,
  component: DesignWorkRoute,
});

/** A deep link while the add-on is off shows the locked page; the work itself is never read. */
function DesignWorkRoute() {
  const { workId } = Route.useParams();
  const { page, chat, env } = Route.useSearch();
  return (
    <MatterDesignRoute env={env}>
      <CanvasWorkView
        key={`${env ?? ""}/${workId}`}
        workId={workId}
        pageId={page}
        chatThreadId={chat ? ThreadId.make(chat) : undefined}
      />
    </MatterDesignRoute>
  );
}
