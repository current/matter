import { createFileRoute, redirect } from "@tanstack/react-router";

const itemSearch = (search: Record<string, unknown>): { item?: string } =>
  typeof search.item === "string" && search.item ? { item: search.item } : {};

/** The bots' inbox is part of Needs you; saved links and older notifications still open it. */
export const Route = createFileRoute("/_chat/bots/inbox")({
  validateSearch: itemSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/needs-you", search, replace: true });
  },
});
