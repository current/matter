import { createFileRoute } from "@tanstack/react-router";

import { ThreadRouteChunk } from "../components/ThreadRouteChunk";

// _chat draws ChatView; this route's chunk brings its code.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  component: ThreadRouteChunk,
});
