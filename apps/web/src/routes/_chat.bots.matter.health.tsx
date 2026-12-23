import { createFileRoute, redirect } from "@tanstack/react-router";

/** Fleet health is part of the Bots page. Old links still open it. */
export const Route = createFileRoute("/_chat/bots/matter/health")({
  beforeLoad: () => {
    throw redirect({ to: "/bots", replace: true });
  },
});
