import { msg, part, plural, select, type M, type Msg } from "gt-i18n";

interface DesignToolCopy {
  readonly row: (status: "inProgress" | "failed" | "other") => string | Msg;
  /** A work group's summary. */
  readonly summary: (count: number) => string | Msg;
}

const DESIGN_TOOLS: ReadonlyMap<string, DesignToolCopy> = new Map<string, DesignToolCopy>([
  [
    "design_guide",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Reading the design guide",
            failed: "Failed to read the design guide",
            other: "Read the design guide",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Read the design guide", other: part`Read the design guide ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_list",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Listing canvases",
            failed: "Failed to list canvases",
            other: "Listed canvases",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Listed canvases", other: part`Listed canvases ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_create_canvas",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Creating a canvas",
            failed: "Failed to create a canvas",
            other: "Created a canvas",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Created a canvas", other: part`Created ${{ count }} canvases` },
        )}`,
    },
  ],
  [
    "design_open_canvas",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Opening a canvas",
            failed: "Failed to open a canvas",
            other: "Opened a canvas",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Opened a canvas", other: part`Opened ${{ count }} canvases` },
        )}`,
    },
  ],
  [
    "design_read_canvas",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Reading a canvas",
            failed: "Failed to read a canvas",
            other: "Read a canvas",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Read a canvas", other: part`Read ${{ count }} canvases` },
        )}`,
    },
  ],
  [
    "design_create_folder",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Creating a folder",
            failed: "Failed to create a folder",
            other: "Created a folder",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Created a folder", other: part`Created ${{ count }} folders` },
        )}`,
    },
  ],
  [
    "design_update_canvas",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Updating a canvas",
            failed: "Failed to update a canvas",
            other: "Updated a canvas",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Updated a canvas", other: part`Updated ${{ count }} canvases` },
        )}`,
    },
  ],
  [
    "design_duplicate_canvas",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Duplicating a canvas",
            failed: "Failed to duplicate a canvas",
            other: "Duplicated a canvas",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Duplicated a canvas", other: part`Duplicated ${{ count }} canvases` },
        )}`,
    },
  ],
  [
    "design_update_pages",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Updating pages",
            failed: "Failed to update pages",
            other: "Updated pages",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Updated pages", other: part`Updated pages ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_put_frame",
    {
      row: (status) =>
        msg`${select(
          { status },
          { inProgress: "Adding a frame", failed: "Failed to add a frame", other: "Added a frame" },
        )}`,
      summary: (count) =>
        msg`${plural({ count }, { one: "Added a frame", other: part`Added ${{ count }} frames` })}`,
    },
  ],
  [
    "design_read_layers",
    {
      row: (status) =>
        msg`${select(
          { status },
          { inProgress: "Reading layers", failed: "Failed to read layers", other: "Read layers" },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Read layers", other: part`Read layers ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_find_layers",
    {
      row: (status) =>
        msg`${select(
          { status },
          { inProgress: "Finding layers", failed: "Failed to find layers", other: "Found layers" },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Searched layers", other: part`Searched layers ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_read_code",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Reading frame code",
            failed: "Failed to read frame code",
            other: "Read frame code",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Read frame code", other: part`Read frame code ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_read_styles",
    {
      row: (status) =>
        msg`${select(
          { status },
          { inProgress: "Reading styles", failed: "Failed to read styles", other: "Read styles" },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Read styles", other: part`Read styles ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_read_selection",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Reading the selection",
            failed: "Failed to read the selection",
            other: "Read the selection",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Read the selection", other: part`Read the selection ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_edit_layers",
    {
      row: (status) =>
        msg`${select(
          { status },
          { inProgress: "Editing layers", failed: "Failed to edit layers", other: "Edited layers" },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Edited layers", other: part`Edited layers ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_update_layout",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Updating the layout",
            failed: "Failed to update the layout",
            other: "Updated the layout",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Updated the layout", other: part`Updated the layout ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_add_font",
    {
      row: (status) =>
        msg`${select(
          { status },
          { inProgress: "Adding a font", failed: "Failed to add a font", other: "Added a font" },
        )}`,
      summary: (count) =>
        msg`${plural({ count }, { one: "Added a font", other: part`Added ${{ count }} fonts` })}`,
    },
  ],
  [
    "design_import_asset",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Importing an asset",
            failed: "Failed to import an asset",
            other: "Imported an asset",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Imported an asset", other: part`Imported ${{ count }} assets` },
        )}`,
    },
  ],
  [
    "design_icons",
    {
      row: (status) =>
        msg`${select(
          { status },
          { inProgress: "Finding icons", failed: "Failed to find icons", other: "Found icons" },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Found icons", other: part`Found icons ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_list_comments",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Reading comments",
            failed: "Failed to read comments",
            other: "Read comments",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Read comments", other: part`Read comments ${{ count }} times` },
        )}`,
    },
  ],
  [
    "design_reply_comment",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Replying to a comment",
            failed: "Failed to reply to a comment",
            other: "Replied to a comment",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Replied to a comment", other: part`Replied to ${{ count }} comments` },
        )}`,
    },
  ],
  [
    "design_screenshot",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Taking a screenshot",
            failed: "Failed to take a screenshot",
            other: "Took a screenshot",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          { one: "Took a screenshot", other: part`Took ${{ count }} screenshots` },
        )}`,
    },
  ],
  [
    "design_compare",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Comparing the design with the build",
            failed: "Failed to compare the design with the build",
            other: "Compared the design with the build",
          },
        )}`,
      summary: (count) =>
        msg`${plural(
          { count },
          {
            one: "Compared the design with the build",
            other: part`Compared the design with the build ${{ count }} times`,
          },
        )}`,
    },
  ],
  [
    "design_finish",
    {
      row: (status) =>
        msg`${select(
          { status },
          {
            inProgress: "Finishing the design",
            failed: "Failed to finish the design",
            other: "Finished the design",
          },
        )}`,
      summary: () => msg("Finished the design"),
    },
  ],
]);

// Names of the T3 MCP server across providers (Codex adds "-direct" for tools outside Code Mode).
const T3_SERVER = /^(?:t3[-_]?code(?:[-_]direct)?)$/i;

/** The Matter Design tool a provider's tool name or title refers to, or null. */
export function resolveMatterDesignToolId(value: string | null | undefined): string | null {
  if (!value) return null;
  let name = value.replace(/\s+(?:complete|completed)\s*$/i, "").trim();
  const mcp = /^mcp__(.+?)__(.+)$/i.exec(name);
  if (mcp) {
    if (!T3_SERVER.test(mcp[1]!)) return null;
    name = mcp[2]!;
  } else {
    const namespaced = /^(t3[-_]?code(?:[-_]direct)?)(?:[.:/]|\s*·\s*)(.+)$/i.exec(name);
    if (namespaced) name = namespaced[2]!;
  }
  return DESIGN_TOOLS.has(name) ? name : null;
}

export function matterDesignToolRowLabel(
  toolId: string,
  status: string | undefined,
  resolve: M,
): string | undefined {
  const copy = DESIGN_TOOLS.get(toolId);
  if (!copy) return undefined;
  const statusKey = status === "inProgress" || status === "failed" ? status : "other";
  return resolve(copy.row(statusKey));
}

export function matterDesignToolSummaryLabel(
  toolId: string,
  count: number,
  resolve: M,
): string | undefined {
  const copy = DESIGN_TOOLS.get(toolId);
  return copy ? resolve(copy.summary(count)) : undefined;
}

/**
 * A work group made only of design calls, in one short line: its two most frequent actions with
 * their counts, then how many other calls it holds ("Edited layers ×4 · Took a screenshot ×3 · +2 more").
 */
export function matterDesignToolGroupSummary(
  counts: ReadonlyMap<string, number>,
  resolve: M,
): string {
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const shown = ranked.slice(0, 2).map(([toolId, count]) => {
    const label = matterDesignToolSummaryLabel(toolId, 1, resolve) ?? toolId;
    return count > 1 ? resolve(msg`${{ label }} ×${{ count }}`) : label;
  });
  const rest = ranked.slice(2).reduce((total, [, count]) => total + count, 0);
  if (rest > 0) shown.push(resolve(msg`+${{ count: rest }} more`));
  return shown.join(" · ");
}
