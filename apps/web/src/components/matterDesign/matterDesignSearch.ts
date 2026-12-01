/** Leaf module: the route files load it eagerly, so it imports nothing of the canvas. */
export type MatterDesignSearch = { page?: string; chat?: string; env?: string };

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

/** `/design` search params: the open page, the chat beside the canvas, and its environment. */
export function validateMatterDesignSearch(search: Record<string, unknown>): MatterDesignSearch {
  const page = text(search.page);
  const chat = text(search.chat);
  const env = text(search.env);
  return {
    ...(page ? { page } : {}),
    ...(chat ? { chat } : {}),
    ...(env ? { env } : {}),
  };
}
