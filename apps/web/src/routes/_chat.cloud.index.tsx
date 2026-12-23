import { createFileRoute, redirect } from "@tanstack/react-router";

/** The old list of cloud sessions: they are rows in the sidebar now. */
export const Route = createFileRoute("/_chat/cloud/")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
