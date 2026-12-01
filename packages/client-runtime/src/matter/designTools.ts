import { msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

interface DesignToolCopy {
  /** Resolve with `{ status }`: inProgress, failed or other. */
  readonly row: string;
  /** Resolve with `{ count }` for a work group's summary. */
  readonly summary: string;
}

const DESIGN_TOOLS: ReadonlyMap<string, DesignToolCopy> = new Map<string, DesignToolCopy>([
  [
    "design_guide",
    {
      row: msg(
        "{status, select, inProgress {Reading the design guide} failed {Failed to read the design guide} other {Read the design guide}}",
      ),
      summary: msg(
        "{count, plural, one {Read the design guide} other {Read the design guide # times}}",
      ),
    },
  ],
  [
    "design_list",
    {
      row: msg(
        "{status, select, inProgress {Listing canvases} failed {Failed to list canvases} other {Listed canvases}}",
      ),
      summary: msg("{count, plural, one {Listed canvases} other {Listed canvases # times}}"),
    },
  ],
  [
    "design_create_canvas",
    {
      row: msg(
        "{status, select, inProgress {Creating a canvas} failed {Failed to create a canvas} other {Created a canvas}}",
      ),
      summary: msg("{count, plural, one {Created a canvas} other {Created # canvases}}"),
    },
  ],
  [
    "design_open_canvas",
    {
      row: msg(
        "{status, select, inProgress {Opening a canvas} failed {Failed to open a canvas} other {Opened a canvas}}",
      ),
      summary: msg("{count, plural, one {Opened a canvas} other {Opened # canvases}}"),
    },
  ],
  [
    "design_read_canvas",
    {
      row: msg(
        "{status, select, inProgress {Reading a canvas} failed {Failed to read a canvas} other {Read a canvas}}",
      ),
      summary: msg("{count, plural, one {Read a canvas} other {Read # canvases}}"),
    },
  ],
  [
    "design_create_folder",
    {
      row: msg(
        "{status, select, inProgress {Creating a folder} failed {Failed to create a folder} other {Created a folder}}",
      ),
      summary: msg("{count, plural, one {Created a folder} other {Created # folders}}"),
    },
  ],
  [
    "design_update_canvas",
    {
      row: msg(
        "{status, select, inProgress {Updating a canvas} failed {Failed to update a canvas} other {Updated a canvas}}",
      ),
      summary: msg("{count, plural, one {Updated a canvas} other {Updated # canvases}}"),
    },
  ],
  [
    "design_duplicate_canvas",
    {
      row: msg(
        "{status, select, inProgress {Duplicating a canvas} failed {Failed to duplicate a canvas} other {Duplicated a canvas}}",
      ),
      summary: msg("{count, plural, one {Duplicated a canvas} other {Duplicated # canvases}}"),
    },
  ],
  [
    "design_update_pages",
    {
      row: msg(
        "{status, select, inProgress {Updating pages} failed {Failed to update pages} other {Updated pages}}",
      ),
      summary: msg("{count, plural, one {Updated pages} other {Updated pages # times}}"),
    },
  ],
  [
    "design_put_frame",
    {
      row: msg(
        "{status, select, inProgress {Adding a frame} failed {Failed to add a frame} other {Added a frame}}",
      ),
      summary: msg("{count, plural, one {Added a frame} other {Added # frames}}"),
    },
  ],
  [
    "design_read_layers",
    {
      row: msg(
        "{status, select, inProgress {Reading layers} failed {Failed to read layers} other {Read layers}}",
      ),
      summary: msg("{count, plural, one {Read layers} other {Read layers # times}}"),
    },
  ],
  [
    "design_find_layers",
    {
      row: msg(
        "{status, select, inProgress {Finding layers} failed {Failed to find layers} other {Found layers}}",
      ),
      summary: msg("{count, plural, one {Searched layers} other {Searched layers # times}}"),
    },
  ],
  [
    "design_read_code",
    {
      row: msg(
        "{status, select, inProgress {Reading frame code} failed {Failed to read frame code} other {Read frame code}}",
      ),
      summary: msg("{count, plural, one {Read frame code} other {Read frame code # times}}"),
    },
  ],
  [
    "design_read_styles",
    {
      row: msg(
        "{status, select, inProgress {Reading styles} failed {Failed to read styles} other {Read styles}}",
      ),
      summary: msg("{count, plural, one {Read styles} other {Read styles # times}}"),
    },
  ],
  [
    "design_read_selection",
    {
      row: msg(
        "{status, select, inProgress {Reading the selection} failed {Failed to read the selection} other {Read the selection}}",
      ),
      summary: msg("{count, plural, one {Read the selection} other {Read the selection # times}}"),
    },
  ],
  [
    "design_edit_layers",
    {
      row: msg(
        "{status, select, inProgress {Editing layers} failed {Failed to edit layers} other {Edited layers}}",
      ),
      summary: msg("{count, plural, one {Edited layers} other {Edited layers # times}}"),
    },
  ],
  [
    "design_update_layout",
    {
      row: msg(
        "{status, select, inProgress {Updating the layout} failed {Failed to update the layout} other {Updated the layout}}",
      ),
      summary: msg("{count, plural, one {Updated the layout} other {Updated the layout # times}}"),
    },
  ],
  [
    "design_add_font",
    {
      row: msg(
        "{status, select, inProgress {Adding a font} failed {Failed to add a font} other {Added a font}}",
      ),
      summary: msg("{count, plural, one {Added a font} other {Added # fonts}}"),
    },
  ],
  [
    "design_import_asset",
    {
      row: msg(
        "{status, select, inProgress {Importing an asset} failed {Failed to import an asset} other {Imported an asset}}",
      ),
      summary: msg("{count, plural, one {Imported an asset} other {Imported # assets}}"),
    },
  ],
  [
    "design_icons",
    {
      row: msg(
        "{status, select, inProgress {Finding icons} failed {Failed to find icons} other {Found icons}}",
      ),
      summary: msg("{count, plural, one {Found icons} other {Found icons # times}}"),
    },
  ],
  [
    "design_list_comments",
    {
      row: msg(
        "{status, select, inProgress {Reading comments} failed {Failed to read comments} other {Read comments}}",
      ),
      summary: msg("{count, plural, one {Read comments} other {Read comments # times}}"),
    },
  ],
  [
    "design_reply_comment",
    {
      row: msg(
        "{status, select, inProgress {Replying to a comment} failed {Failed to reply to a comment} other {Replied to a comment}}",
      ),
      summary: msg("{count, plural, one {Replied to a comment} other {Replied to # comments}}"),
    },
  ],
  [
    "design_screenshot",
    {
      row: msg(
        "{status, select, inProgress {Taking a screenshot} failed {Failed to take a screenshot} other {Took a screenshot}}",
      ),
      summary: msg("{count, plural, one {Took a screenshot} other {Took # screenshots}}"),
    },
  ],
  [
    "design_compare",
    {
      row: msg(
        "{status, select, inProgress {Comparing the design with the build} failed {Failed to compare the design with the build} other {Compared the design with the build}}",
      ),
      summary: msg(
        "{count, plural, one {Compared the design with the build} other {Compared the design with the build # times}}",
      ),
    },
  ],
  [
    "design_finish",
    {
      row: msg(
        "{status, select, inProgress {Finishing the design} failed {Failed to finish the design} other {Finished the design}}",
      ),
      summary: msg("Finished the design"),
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
  resolve: MFunctionType,
): string | undefined {
  const copy = DESIGN_TOOLS.get(toolId);
  if (!copy) return undefined;
  const statusKey = status === "inProgress" || status === "failed" ? status : "other";
  return resolve(copy.row, { status: statusKey });
}

export function matterDesignToolSummaryLabel(
  toolId: string,
  count: number,
  resolve: MFunctionType,
): string | undefined {
  const copy = DESIGN_TOOLS.get(toolId);
  return copy ? resolve(copy.summary, { count }) : undefined;
}

/**
 * A work group made only of design calls, in one short line: its two most frequent actions with
 * their counts, then how many other calls it holds ("Edited layers ×4 · Took a screenshot ×3 · +2 more").
 */
export function matterDesignToolGroupSummary(
  counts: ReadonlyMap<string, number>,
  resolve: MFunctionType,
): string {
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const shown = ranked.slice(0, 2).map(([toolId, count]) => {
    const label = matterDesignToolSummaryLabel(toolId, 1, resolve) ?? toolId;
    return count > 1 ? resolve(msg("{label} ×{count}", { label, count })) : label;
  });
  const rest = ranked.slice(2).reduce((total, [, count]) => total + count, 0);
  if (rest > 0) shown.push(resolve(msg("+{count} more", { count: rest })));
  return shown.join(" · ");
}
